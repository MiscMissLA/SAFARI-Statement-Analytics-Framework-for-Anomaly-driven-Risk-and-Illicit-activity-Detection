"""Real-time Mule Account predictor powered by SAFARI's trained Random Forest model (SAFARI_MULE_RF_v1).

Model bundle staged from New_Mule_Dataset/SAFARI_MULE_MODEL_v1_20261128_180746/:
  - 29 account-level numeric features (feature_contract.json)
  - 400-tree RandomForestClassifier (class_weight="balanced_subsample", n_jobs=1 for low-latency single-row inference)
  - Operating threshold: 0.22 (F1/precision-optimized on 2018 temporal holdout)
  - Label provenance: Synthetic AMLSim scenario labels (not verified criminal ground truth)
"""

from __future__ import annotations

import hashlib
import json
import math
import warnings
from pathlib import Path
from typing import Any, Dict, List

import joblib
import pandas as pd

from backend.unified_stream_data import next_stream_record

BASE_DIR = Path(__file__).resolve().parent.parent
MULE_MODEL_PATH = BASE_DIR / "models" / "fl" / "safari_mule_rf_v1" / "safari_random_forest.joblib"
MULE_CONTRACT_PATH = BASE_DIR / "models" / "fl" / "safari_mule_rf_v1" / "feature_contract.json"

MODEL_VERSION = "SAFARI_MULE_RF_v1"
FEATURE_SCHEMA_ID = "mule_account_29_v1"
LABEL_PROVENANCE = "SYNTHETIC_AMLSIM_2018_HOLDOUT"

_contract = json.loads(MULE_CONTRACT_PATH.read_text(encoding="utf-8"))
MULE_FEATURES: List[str] = list(_contract["feature_order"])
MULE_FEATURE_SET = frozenset(MULE_FEATURES)
OPERATING_THRESHOLD: float = float(_contract.get("decision_threshold", 0.22))
MULE_MODEL_SHA256: str = hashlib.sha256(MULE_MODEL_PATH.read_bytes()).hexdigest()


def _load_rf_model(model_path: Path) -> Any:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        rf = joblib.load(model_path)
    # Single-threaded prediction avoids threadpool overhead on 1-row Kafka events (~15 ms vs ~50 ms).
    if hasattr(rf, "n_jobs"):
        rf.n_jobs = 1
    return rf


model = _load_rf_model(MULE_MODEL_PATH)
MULE_NUM_TREES: int = int(getattr(model, "n_estimators", 400))


def validate_mule_feature_value(value: Any) -> bool:
    """Mule feature contract forbids missing, boolean, non-numeric, NaN, and infinite values."""
    if value is None or isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return math.isfinite(float(value))
    return False


def prepare_mule_input(features: Dict[str, Any]) -> pd.DataFrame:
    """Prepare a 1-row float64 DataFrame matching the exact 29-feature SAFARI_MULE_RF_v1 signature."""
    row: Dict[str, float] = {}
    for col in MULE_FEATURES:
        val = features.get(col)
        if not validate_mule_feature_value(val):
            raise ValueError(f"Invalid or missing numeric value for Mule feature {col!r}: {val!r}")
        row[col] = float(val)
    return pd.DataFrame([row], columns=MULE_FEATURES)


def score_mule_input(frame: pd.DataFrame) -> Dict[str, Any]:
    """Run genuine RandomForestClassifier prediction using SAFARI_MULE_RF_v1."""
    prob = float(model.predict_proba(frame)[0, 1])
    pred = 1 if prob >= OPERATING_THRESHOLD else 0
    return {
        "probability": prob,
        "prediction": pred,
        "threshold": OPERATING_THRESHOLD,
        "model_version": MODEL_VERSION,
        "num_trees": MULE_NUM_TREES,
    }


def mule_risk_level(probability: float) -> str:
    if probability >= 0.50:
        return "CRITICAL"
    if probability >= OPERATING_THRESHOLD:
        return "HIGH"
    if probability >= 0.05:
        return "MEDIUM"
    return "LOW"


def simulate_mule() -> Dict[str, Any]:
    """One-off simulation using the unified 2018 holdout stream dataset and Mule RF model."""
    from backend.explainability import explain_mule

    rec = next_stream_record("MULE", randomize=True)
    frame = prepare_mule_input(rec["model_features"])
    scored = score_mule_input(frame)
    prob = scored["probability"]
    risk = mule_risk_level(prob)
    explainability = explain_mule(frame, prob)
    return {
        "model": "MULE",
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
