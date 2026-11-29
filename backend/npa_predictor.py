"""Real-time NPA credit-risk predictor powered by SAFARI's trained Phase C2.3 FL LightGBM model (NPA_REF_LGBM_50_R5)."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List

import lightgbm as lgb
import pandas as pd

from backend.unified_stream_data import next_stream_record

BASE_DIR = Path(__file__).resolve().parent.parent
NPA_FL_MODEL_PATH = BASE_DIR / "models" / "fl" / "npa_ref_lgbm_50_r5" / "model.txt"
NPA_PREP_PATH = BASE_DIR / "models" / "fl" / "npa_ref_lgbm_50_r5" / "reference_preprocessor.json"

MODEL_VERSION = "NPA_REF_LGBM_50_R5"
FEATURE_SCHEMA_ID = "npa_processed_35_v1"
OPERATING_THRESHOLD = 0.744205  # Validation-calibrated 5.0% FPR operating threshold (Round 5)

_prep = json.loads(NPA_PREP_PATH.read_text(encoding="utf-8"))
NPA_CATEGORY_MAPS: Dict[str, List[str]] = _prep.get("category_classes", {})
NPA_LEARNED_MEDIANS: Dict[str, float] = _prep.get("learned_medians", {})
NPA_LEARNED_MODES: Dict[str, str] = _prep.get("learned_modes", {})
NPA_CATEGORICAL_FEATURES: List[str] = list(NPA_CATEGORY_MAPS.keys())

def _load_lgb_booster_lf_safe(model_path: Path) -> lgb.Booster:
    """Load LightGBM text model after normalizing CRLF -> LF so Windows Git autocrlf never breaks tree_sizes offsets."""
    raw_text = model_path.read_bytes().decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    return lgb.Booster(model_str=raw_text)


model = _load_lgb_booster_lf_safe(NPA_FL_MODEL_PATH)
NPA_FEATURES: List[str] = list(model.feature_name())
NPA_FEATURE_SET = frozenset(NPA_FEATURES)
NPA_NUM_TREES: int = int(model.num_trees())

# Precompute reverse lookup map: category string -> integer code used by NPA_REF_LGBM_50
_CAT_TO_CODE: Dict[str, Dict[str, float]] = {
    col: {cat: float(idx) for idx, cat in enumerate(cats)}
    for col, cats in NPA_CATEGORY_MAPS.items()
}


def validate_npa_category_value(col: str, value: Any) -> bool:
    """Accept either a valid category label string OR a valid integer category code."""
    classes = NPA_CATEGORY_MAPS.get(col)
    if not classes:
        return True
    if isinstance(value, str):
        return value in _CAT_TO_CODE[col]
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)):
        code = int(round(float(value)))
        return 0 <= code < len(classes)
    return False


def display_npa_feature_value(col: str, value: Any) -> Any:
    """Convert numeric category codes back to readable category strings for SHAP display."""
    classes = NPA_CATEGORY_MAPS.get(col)
    if classes and isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)):
        code = int(round(float(value)))
        if 0 <= code < len(classes):
            return classes[code]
    return value


def prepare_npa_input(features: Dict[str, Any]) -> pd.DataFrame:
    """Prepare a 1-row numeric DataFrame matching the exact trained 35-feature NPA_REF_LGBM_50_R5 signature."""
    row: Dict[str, float] = {}
    for col in NPA_FEATURES:
        val = features.get(col)
        if col in NPA_CATEGORY_MAPS:
            if isinstance(val, str):
                row[col] = _CAT_TO_CODE[col][val]
            else:
                row[col] = float(int(round(float(val))))
        else:
            if val is None or (isinstance(val, float) and not math.isfinite(val)):
                row[col] = float(NPA_LEARNED_MEDIANS.get(col, 0.0))
            else:
                row[col] = float(val)
    return pd.DataFrame([row], columns=NPA_FEATURES)


def score_npa_input(frame: pd.DataFrame) -> Dict[str, Any]:
    """Run genuine LightGBM Booster prediction using NPA_REF_LGBM_50_R5."""
    prob = float(model.predict(frame)[0])
    pred = 1 if prob >= OPERATING_THRESHOLD else 0
    return {
        "probability": prob,
        "prediction": pred,
        "threshold": OPERATING_THRESHOLD,
        "model_version": MODEL_VERSION,
        "num_trees": NPA_NUM_TREES,
    }


def npa_risk_level(probability: float) -> str:
    if probability >= 0.85:
        return "CRITICAL"
    if probability >= OPERATING_THRESHOLD:
        return "HIGH"
    if probability >= 0.55:
        return "MEDIUM"
    return "LOW"


def simulate_npa() -> Dict[str, Any]:
    """One-off simulation using the unified preprocessed dataset and NPA FL model."""
    from backend.explainability import explain_npa

    rec = next_stream_record("NPA", randomize=True)
    frame = prepare_npa_input(rec["model_features"])
    scored = score_npa_input(frame)
    prob = scored["probability"]
    risk = npa_risk_level(prob)
    explainability = explain_npa(frame, prob)
    return {
        "model": "NPA",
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
