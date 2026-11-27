"""Phase 1 Builder: Copy trained FL LightGBM models + schemas and build the unified
label-free APP (39-feature) + NPA (35-feature) preprocessed real-time streaming dataset.

Strictly read-only with respect to source datasets; protected PHASE_B_TEST is never touched.
"""

from __future__ import annotations

import hashlib
import json
import math
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd

BOI_ROOT = Path(r"c:\Users\Harsh\OneDrive\Desktop\BOI_Hackathon")
TARGET_ROOT = BOI_ROOT / "safari_unified_option1"

APP_FL_MODEL_SRC = (
    BOI_ROOT
    / "serving"
    / "simulation_data"
    / "r5_hybrid_experiment"
    / "models"
    / "app"
    / "federated"
    / "APP_FL_HYBRID_R5_v1"
    / "model.txt"
)
APP_SCHEMA_SRC = BOI_ROOT / "serving" / "model" / "feature_schema.json"
NPA_FL_MODEL_SRC = (
    BOI_ROOT
    / "scratch"
    / "npa_phase_c2_3"
    / "checkpoints"
    / "stage_d_ext_lgbm50_r5"
    / "round_05_accepted"
    / "model.txt"
)
NPA_PREP_SRC = BOI_ROOT / "serving" / "npa_model" / "reference_preprocessor.json"

APP_DATASET_SRC = BOI_ROOT / "app_fl" / "sites_data" / "cached_splits" / "global_test.pkl"
NPA_DATASET_SRC = BOI_ROOT / "scratch" / "npa_phase_c2_1" / "results" / "X_val.joblib"

PROHIBITED_LABELS = {
    "isFraud",
    "app_fraud_label",
    "app_fraud_suspected",
    "app_fraud_risk_score",
    "TARGET",
    "target",
    "label",
    "ground_truth",
}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    h.update(path.read_bytes())
    return h.hexdigest()


def _clean_val(v: Any) -> Any:
    if isinstance(v, (np.generic,)):
        v = v.item()
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if pd.isna(v):
        return None
    return v


def main() -> None:
    rng = np.random.default_rng(42)

    # 1. Stage trained FL models & contracts into safari_unified_option1/models/fl/
    app_model_dir = TARGET_ROOT / "models" / "fl" / "app_fl_hybrid_r5_v1"
    npa_model_dir = TARGET_ROOT / "models" / "fl" / "npa_ref_lgbm_50_r5"
    app_model_dir.mkdir(parents=True, exist_ok=True)
    npa_model_dir.mkdir(parents=True, exist_ok=True)

    app_model_dst = app_model_dir / "model.txt"
    app_schema_dst = app_model_dir / "feature_schema.json"
    npa_model_dst = npa_model_dir / "model.txt"
    npa_prep_dst = npa_model_dir / "reference_preprocessor.json"

    shutil.copy2(APP_FL_MODEL_SRC, app_model_dst)
    shutil.copy2(APP_SCHEMA_SRC, app_schema_dst)
    shutil.copy2(NPA_FL_MODEL_SRC, npa_model_dst)
    shutil.copy2(NPA_PREP_SRC, npa_prep_dst)

    app_booster = lgb.Booster(model_file=str(app_model_dst))
    npa_booster = lgb.Booster(model_file=str(npa_model_dst))
    app_features: List[str] = list(app_booster.feature_name())
    npa_features: List[str] = list(npa_booster.feature_name())
    npa_prep = json.loads(npa_prep_dst.read_text(encoding="utf-8"))
    npa_cat_classes: Dict[str, List[str]] = npa_prep.get("category_classes", {})

    assert len(app_features) == 39, f"Expected 39 APP features, got {len(app_features)}"
    assert len(npa_features) == 35, f"Expected 35 NPA features, got {len(npa_features)}"
    assert set(app_features).isdisjoint(set(npa_features)), "APP and NPA feature sets must be completely disjoint"

    fl_manifest = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "models": {
            "APP": {
                "model_version": "APP_FL_HYBRID_R5_v1",
                "algorithm": "FedGBDT-Hybrid (LightGBM 10 trees: 4 shared + 6 residual)",
                "model_path": "models/fl/app_fl_hybrid_r5_v1/model.txt",
                "schema_path": "models/fl/app_fl_hybrid_r5_v1/feature_schema.json",
                "model_sha256": _sha256(app_model_dst),
                "num_trees": int(app_booster.num_trees()),
                "feature_count": len(app_features),
                "feature_schema_id": "app_ablated_39_v1",
                "trained_features": app_features,
                "operating_threshold": 0.997426,
                "threshold_description": "Validation-calibrated strict 0.1% FPR operating threshold",
            },
            "NPA": {
                "model_version": "NPA_REF_LGBM_50_R5",
                "algorithm": "Phase C2.3 Flower Sufficient-Statistics Newton FL (LightGBM 50 trees, Round 5)",
                "model_path": "models/fl/npa_ref_lgbm_50_r5/model.txt",
                "preprocessor_path": "models/fl/npa_ref_lgbm_50_r5/reference_preprocessor.json",
                "model_sha256": _sha256(npa_model_dst),
                "num_trees": int(npa_booster.num_trees()),
                "feature_count": len(npa_features),
                "feature_schema_id": "npa_processed_35_v1",
                "trained_features": npa_features,
                "operating_threshold": 0.744205,
                "threshold_description": "Validation-calibrated 5.0% FPR operating threshold",
            },
        },
    }
    (TARGET_ROOT / "models" / "fl" / "fl_models_manifest.json").write_text(
        json.dumps(fl_manifest, indent=2) + "\n", encoding="utf-8"
    )

    # 2. Sample 1,000 preprocessed APP rows (label-free, stratified by APP FL score band so stream has normal + high-risk events)
    df_app = pd.read_pickle(APP_DATASET_SRC)
    df_app = df_app.dropna(subset=["type", "cop_result", "salary_band", "employment_status"]).reset_index(drop=True)
    app_cats = ["type", "cop_result", "salary_band", "employment_status"]
    app_cat_vocabs = {
        "type": ["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER"],
        "cop_result": ["FAIL", "PASS"],
        "salary_band": ["High", "Low", "Medium", "Very High"],
        "employment_status": ["Employed", "Retired", "Self-Employed", "Student", "Unemployed"],
    }
    X_app_score = df_app[app_features].copy()
    for col in app_cats:
        X_app_score[col] = pd.Categorical(X_app_score[col].astype(str), categories=app_cat_vocabs[col])
    app_probs = np.asarray(app_booster.predict(X_app_score), dtype=float)

    high_app_idx = np.where(app_probs >= 0.997426)[0]
    med_app_idx = np.where((app_probs >= 0.05) & (app_probs < 0.997426))[0]
    low_app_idx = np.where(app_probs < 0.05)[0]

    pick_app_high = rng.choice(high_app_idx, size=min(120, len(high_app_idx)), replace=False)
    pick_app_med = rng.choice(med_app_idx, size=min(80, len(med_app_idx)), replace=False)
    pick_app_low = rng.choice(low_app_idx, size=1000 - len(pick_app_high) - len(pick_app_med), replace=False)
    selected_app_idx = np.concatenate([pick_app_high, pick_app_med, pick_app_low])
    rng.shuffle(selected_app_idx)

    # 3. Sample 1,000 preprocessed NPA rows from X_val.joblib (PHASE_B_TEST untouched; label-free)
    X_npa = joblib.load(NPA_DATASET_SRC).reset_index(drop=True)
    npa_probs = np.asarray(npa_booster.predict(X_npa[npa_features]), dtype=float)
    high_npa_idx = np.where(npa_probs >= 0.744205)[0]
    med_npa_idx = np.where((npa_probs >= 0.55) & (npa_probs < 0.744205))[0]
    low_npa_idx = np.where(npa_probs < 0.55)[0]

    pick_npa_high = rng.choice(high_npa_idx, size=min(150, len(high_npa_idx)), replace=False)
    pick_npa_med = rng.choice(med_npa_idx, size=min(200, len(med_npa_idx)), replace=False)
    pick_npa_low = rng.choice(low_npa_idx, size=1000 - len(pick_npa_high) - len(pick_npa_med), replace=False)
    selected_npa_idx = np.concatenate([pick_npa_high, pick_npa_med, pick_npa_low])
    rng.shuffle(selected_npa_idx)

    banks = ["client_1", "client_2", "client_3"]

    app_records: List[Dict[str, Any]] = []
    for i, idx in enumerate(selected_app_idx):
        row = df_app.iloc[int(idx)]
        feats = {col: _clean_val(row[col]) for col in app_features}
        assert not (set(feats.keys()) & PROHIBITED_LABELS)
        app_records.append(
            {
                "record_id": f"APP_ROW_{int(idx):06d}",
                "domain": "APP",
                "event_type": "payment.initiated" if i % 2 == 0 else "payment.completed",
                "entity_id": f"ACC-PAY-{int(idx):06d}",
                "bank_id": banks[int(idx) % 3],
                "source": "unified_stream:APP_preprocessed",
                "feature_schema_id": "app_ablated_39_v1",
                "model_features": feats,
            }
        )

    npa_records: List[Dict[str, Any]] = []
    for i, idx in enumerate(selected_npa_idx):
        row = X_npa.iloc[int(idx)]
        feats: Dict[str, Any] = {}
        for col in npa_features:
            val = _clean_val(row[col])
            if col in npa_cat_classes and val is not None:
                code = int(round(float(val)))
                classes = npa_cat_classes[col]
                if 0 <= code < len(classes):
                    feats[col] = classes[code]
                else:
                    feats[col] = npa_prep.get("learned_modes", {}).get(col, classes[0])
            else:
                feats[col] = val
        assert not (set(feats.keys()) & PROHIBITED_LABELS)
        npa_records.append(
            {
                "record_id": f"NPA_ROW_{int(idx):06d}",
                "domain": "NPA",
                "event_type": "loan.application_submitted" if i % 3 != 0 else "loan.repayment_posted",
                "entity_id": f"LOAN-APP-{int(idx):06d}",
                "bank_id": banks[int(idx) % 3],
                "source": "unified_stream:NPA_preprocessed",
                "feature_schema_id": "npa_processed_35_v1",
                "model_features": feats,
            }
        )

    # Interleave APP and NPA deterministically so every stream slice has both domains
    unified: List[Dict[str, Any]] = []
    for a, n in zip(app_records, npa_records):
        unified.append(a)
        unified.append(n)

    out_dir = TARGET_ROOT / "data" / "streaming"
    out_dir.mkdir(parents=True, exist_ok=True)
    jsonl_path = out_dir / "unified_app_npa_stream_dataset.jsonl"
    with jsonl_path.open("w", encoding="utf-8") as fh:
        for rec in unified:
            fh.write(json.dumps(rec) + "\n")

    manifest = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "dataset_file": "data/streaming/unified_app_npa_stream_dataset.jsonl",
        "dataset_sha256": _sha256(jsonl_path),
        "total_records": len(unified),
        "app_records": len(app_records),
        "npa_records": len(npa_records),
        "labels_stripped": True,
        "protected_phase_b_test_accessed": False,
        "sources": {
            "APP": "app_fl/sites_data/cached_splits/global_test.pkl (39 preprocessed features, step 651..743, label-free)",
            "NPA": "scratch/npa_phase_c2_1/results/X_val.joblib (35 preprocessed features, PHASE_B_TEST untouched, label-free)",
        },
        "feature_contracts": {
            "APP": {"schema_id": "app_ablated_39_v1", "feature_count": 39, "features": app_features},
            "NPA": {"schema_id": "npa_processed_35_v1", "feature_count": 35, "features": npa_features},
        },
    }
    manifest_path = out_dir / "unified_stream_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(f"Copied APP FL model: {app_model_dst.stat().st_size:,} bytes ({app_booster.num_trees()} trees, 39 features)")
    print(f"Copied NPA FL model: {npa_model_dst.stat().st_size:,} bytes ({npa_booster.num_trees()} trees, 35 features)")
    print(f"Wrote unified dataset: {jsonl_path.name} ({jsonl_path.stat().st_size:,} bytes, {len(unified)} records)")


if __name__ == "__main__":
    main()
