"""Real-time APP fraud predictor powered by SAFARI's trained FedGBDT-Hybrid FL LightGBM model (APP_FL_HYBRID_R5_v1)."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List

import lightgbm as lgb
import pandas as pd

from backend.unified_stream_data import next_stream_record

BASE_DIR = Path(__file__).resolve().parent.parent
APP_FL_MODEL_PATH = BASE_DIR / "models" / "fl" / "app_fl_hybrid_r5_v1" / "model.txt"
APP_SCHEMA_PATH = BASE_DIR / "models" / "fl" / "app_fl_hybrid_r5_v1" / "feature_schema.json"

MODEL_VERSION = "APP_FL_HYBRID_R5_v1"
FEATURE_SCHEMA_ID = "app_ablated_39_v1"
OPERATING_THRESHOLD = 0.997426  # Validation-calibrated strict 0.1% FPR operating threshold

APP_CATEGORY_MAP: Dict[str, List[str]] = {
    "type": ["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER"],
    "cop_result": ["FAIL", "PASS"],
    "salary_band": ["High", "Low", "Medium", "Very High"],
    "employment_status": ["Employed", "Retired", "Self-Employed", "Student", "Unemployed"],
}

def _load_lgb_booster_lf_safe(model_path: Path) -> lgb.Booster:
    """Load LightGBM text model after normalizing CRLF -> LF so Windows Git autocrlf never breaks tree_sizes offsets."""
    raw_text = model_path.read_bytes().decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    return lgb.Booster(model_str=raw_text)


model = _load_lgb_booster_lf_safe(APP_FL_MODEL_PATH)
APP_FEATURES: List[str] = list(model.feature_name())
APP_FEATURE_SET = frozenset(APP_FEATURES)
APP_CATEGORICAL_FEATURES: List[str] = list(APP_CATEGORY_MAP.keys())
APP_NUM_TREES: int = int(model.num_trees())

_schema_meta = json.loads(APP_SCHEMA_PATH.read_text(encoding="utf-8")) if APP_SCHEMA_PATH.is_file() else {}


def prepare_app_input(features: Dict[str, Any]) -> pd.DataFrame:
    """Prepare a 1-row DataFrame in the exact trained 39-feature order with LightGBM categorical dtypes."""
    row: Dict[str, Any] = {}
    for col in APP_FEATURES:
        val = features.get(col)
        if col in APP_CATEGORY_MAP:
            row[col] = str(val)
        else:
            fval = float(val) if val is not None else float("nan")
            if not math.isfinite(fval):
                fval = 0.0
            row[col] = fval
    frame = pd.DataFrame([row], columns=APP_FEATURES)
    for col, categories in APP_CATEGORY_MAP.items():
        frame[col] = pd.Categorical(frame[col], categories=categories)
    return frame


def score_app_input(frame: pd.DataFrame) -> Dict[str, Any]:
    """Run genuine LightGBM Booster prediction using APP_FL_HYBRID_R5_v1."""
    prob = float(model.predict(frame)[0])
    pred = 1 if prob >= OPERATING_THRESHOLD else 0
    return {
        "probability": prob,
        "prediction": pred,
        "threshold": OPERATING_THRESHOLD,
        "model_version": MODEL_VERSION,
        "num_trees": APP_NUM_TREES,
    }


def app_risk_level(probability: float) -> str:
    if probability >= OPERATING_THRESHOLD:
        return "CRITICAL"
    if probability >= 0.70:
        return "HIGH"
    if probability >= 0.15:
        return "MEDIUM"
    return "LOW"


def simulate_app() -> Dict[str, Any]:
    """One-off simulation using the unified preprocessed dataset and APP FL model."""
    from backend.explainability import explain_app

    rec = next_stream_record("APP", randomize=True)
    frame = prepare_app_input(rec["model_features"])
    scored = score_app_input(frame)
    prob = scored["probability"]
    risk = app_risk_level(prob)
    explainability = explain_app(frame, prob)
    return {
        "model": "APP",
        "model_version": MODEL_VERSION,
        "record_id": rec["record_id"],
        "entity_id": rec["entity_id"],
        "bank_id": rec["bank_id"],
        "probability": round(prob, 6),
        "prediction": scored["prediction"],
        "threshold": OPERATING_THRESHOLD,
        "risk_level": risk,
        "explainability": explainability,
    }
