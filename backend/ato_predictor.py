"""Real-time ATO (Account Takeover) predictor powered by SAFARI's Improved XGBoost v2 model (SAFARI_ATO_XGB_v2).

Model bundle staged from New_ATO_Dataset/New_ATO_Dataset/:
  - 34 behavioral & session features (feature_names.json; 4 target-leakage columns removed before training)
  - XGBoost Classifier (best_iteration=11 -> 12 active trees out of 87 boosted rounds)
  - Operating threshold: 0.498 (validation-selected high-recall triage operating point)
  - Evaluation split: chronological final 15% test split (X_test.npy, N=750,000; ROC-AUC 0.5945, Recall 99.58%)
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd
import xgboost as xgb

from backend.unified_stream_data import next_stream_record

BASE_DIR = Path(__file__).resolve().parent.parent
ATO_MODEL_PATH = BASE_DIR / "models" / "fl" / "safari_ato_xgb_v2" / "xgboost_improved_fraud_model.json"
ATO_FEATURES_PATH = BASE_DIR / "models" / "fl" / "safari_ato_xgb_v2" / "feature_names.json"
ATO_REPORT_PATH = BASE_DIR / "models" / "fl" / "safari_ato_xgb_v2" / "improved_xgboost_final_report.json"
ATO_DISPLAY_CATS_PATH = BASE_DIR / "models" / "fl" / "safari_ato_xgb_v2" / "display_categories.json"

MODEL_VERSION = "SAFARI_ATO_XGB_v2"
FEATURE_SCHEMA_ID = "ato_behavioral_34_v2"
LABEL_PROVENANCE = "CHRONOLOGICAL_TEST_SPLIT_X_TEST"

ATO_FEATURES: List[str] = list(json.loads(ATO_FEATURES_PATH.read_text(encoding="utf-8")))
ATO_FEATURE_SET = frozenset(ATO_FEATURES)
_report = json.loads(ATO_REPORT_PATH.read_text(encoding="utf-8"))
OPERATING_THRESHOLD: float = float(_report.get("selected_threshold_from_validation", 0.498))
ATO_DISPLAY_CATEGORIES: Dict[str, List[str]] = (
    json.loads(ATO_DISPLAY_CATS_PATH.read_text(encoding="utf-8")) if ATO_DISPLAY_CATS_PATH.is_file() else {}
)
ATO_MODEL_SHA256: str = hashlib.sha256(ATO_MODEL_PATH.read_bytes()).hexdigest()

model = xgb.XGBClassifier()
model.load_model(str(ATO_MODEL_PATH))
ATO_BEST_ITERATION: int = int(getattr(model, "best_iteration", _report.get("best_iteration", 11)))
ATO_NUM_TREES: int = ATO_BEST_ITERATION + 1


def validate_ato_feature_value(value: Any) -> bool:
    """ATO feature contract requires finite numeric values for all 34 preprocessed features."""
    if value is None or isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return math.isfinite(float(value))
    return False


def display_ato_feature_value(col: str, value: Any) -> Any:
    """Convert low-cardinality ordinal codes back to readable labels for SHAP display."""
    classes = ATO_DISPLAY_CATEGORIES.get(col)
    if classes and isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)):
        code = int(round(float(value)))
        if 0 <= code < len(classes):
            return classes[code]
    return value


def prepare_ato_input(features: Dict[str, Any]) -> pd.DataFrame:
    """Prepare a 1-row float32 DataFrame matching the exact 34-feature SAFARI_ATO_XGB_v2 signature."""
    row: Dict[str, float] = {}
    for col in ATO_FEATURES:
        val = features.get(col)
        if not validate_ato_feature_value(val):
            raise ValueError(f"Invalid or missing numeric value for ATO feature {col!r}: {val!r}")
        row[col] = float(val)
    return pd.DataFrame([row], columns=ATO_FEATURES).astype(np.float32)


def score_ato_input(frame: pd.DataFrame) -> Dict[str, Any]:
    """Run genuine XGBoost inference using SAFARI_ATO_XGB_v2 (respecting best_iteration=11)."""
    arr = frame[ATO_FEATURES].to_numpy(dtype=np.float32)
    prob = float(model.predict_proba(arr)[0, 1])
    pred = 1 if prob >= OPERATING_THRESHOLD else 0
    return {
        "probability": prob,
        "prediction": pred,
        "threshold": OPERATING_THRESHOLD,
        "model_version": MODEL_VERSION,
        "num_trees": ATO_NUM_TREES,
    }


def ato_risk_level(probability: float) -> str:
    if probability >= 0.530:
        return "CRITICAL"
    if probability >= OPERATING_THRESHOLD:
        return "HIGH"
    if probability >= 0.400:
        return "MEDIUM"
    return "LOW"


def simulate_ato() -> Dict[str, Any]:
    """One-off simulation using the unified chronological X_test stream dataset and ATO XGBoost model."""
    from backend.explainability import explain_ato

    rec = next_stream_record("ATO", randomize=True)
    frame = prepare_ato_input(rec["model_features"])
    scored = score_ato_input(frame)
    prob = scored["probability"]
    risk = ato_risk_level(prob)
    explainability = explain_ato(frame, prob)
    return {
        "model": "ATO",
        "model_version": MODEL_VERSION,
        "record_id": rec["record_id"],
        "entity_id": rec["entity_id"],
        "bank_id": rec["bank_id"],
        "probability": round(prob, 6),
        "prediction": scored["prediction"],
        "threshold": OPERATING_THRESHOLD,
        "risk_level": risk,
        "label_provenance": LABEL_PROVENANCE,
        "explainability": explainability,
    }
