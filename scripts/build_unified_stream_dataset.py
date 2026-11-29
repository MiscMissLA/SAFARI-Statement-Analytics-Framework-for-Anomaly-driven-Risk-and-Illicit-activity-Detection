"""Phase 1 Builder: Copy trained FL LightGBM models (APP, NPA) + Mule Random Forest model
+ ATO XGBoost v2 model & contracts, and build the unified label-free
APP (39f) + NPA (35f) + MULE (29f) + ATO (34f) preprocessed real-time streaming dataset.

Strictly read-only with respect to source datasets; protected PHASE_B_TEST is never touched,
Mule records are drawn exclusively from 2018_temporal_holdout (zero dev rows), and
ATO records are drawn exclusively from chronological X_test.npy (final 15% holdout, label-free).
"""

from __future__ import annotations

import hashlib
import json
import math
import shutil
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
import xgboost as xgb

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

MULE_BUNDLE_SRC = BOI_ROOT / "New_Mule_Dataset" / "SAFARI_MULE_MODEL_v1_20261128_180746"
MULE_MODEL_SRC = MULE_BUNDLE_SRC / "model" / "safari_random_forest.joblib"
MULE_CONTRACT_SRC = MULE_BUNDLE_SRC / "contract" / "feature_contract.json"

ATO_BUNDLE_SRC = BOI_ROOT / "New_ATO_Dataset" / "New_ATO_Dataset"
ATO_MODEL_SRC = ATO_BUNDLE_SRC / "trained_models_v2" / "xgboost_improved_fraud_model.json"
ATO_FEATURES_SRC = ATO_BUNDLE_SRC / "feature_names.json"
ATO_METADATA_SRC = ATO_BUNDLE_SRC / "metadata.json"
ATO_REPORT_SRC = ATO_BUNDLE_SRC / "model_results_v2" / "improved_xgboost_final_report.json"
ATO_ENCODER_SRC = ATO_BUNDLE_SRC / "categorical_encoder.joblib"
ATO_X_TEST_SRC = ATO_BUNDLE_SRC / "X_test.npy"

APP_DATASET_SRC = BOI_ROOT / "app_fl" / "sites_data" / "cached_splits" / "global_test.pkl"
NPA_DATASET_SRC = BOI_ROOT / "scratch" / "npa_phase_c2_1" / "results" / "X_val.joblib"
MULE_DATASET_SRC = BOI_ROOT / "New_Mule_Dataset" / "safari_consolidated_model_dataset.csv.gz"

PROHIBITED_LABELS = {
    "isFraud",
    "is_fraud",
    "app_fraud_label",
    "app_fraud_suspected",
    "app_fraud_risk_score",
    "TARGET",
    "target",
    "label",
    "ground_truth",
    "dataset_split",
    "account_key",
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

    # 1. Stage trained FL models, Mule RF bundle & ATO XGBoost v2 bundle into safari_unified_option1/models/fl/
    app_model_dir = TARGET_ROOT / "models" / "fl" / "app_fl_hybrid_r5_v1"
    npa_model_dir = TARGET_ROOT / "models" / "fl" / "npa_ref_lgbm_50_r5"
    mule_model_dir = TARGET_ROOT / "models" / "fl" / "safari_mule_rf_v1"
    ato_model_dir = TARGET_ROOT / "models" / "fl" / "safari_ato_xgb_v2"
    app_model_dir.mkdir(parents=True, exist_ok=True)
    npa_model_dir.mkdir(parents=True, exist_ok=True)
    mule_model_dir.mkdir(parents=True, exist_ok=True)
    ato_model_dir.mkdir(parents=True, exist_ok=True)

    app_model_dst = app_model_dir / "model.txt"
    app_schema_dst = app_model_dir / "feature_schema.json"
    npa_model_dst = npa_model_dir / "model.txt"
    npa_prep_dst = npa_model_dir / "reference_preprocessor.json"
    mule_model_dst = mule_model_dir / "safari_random_forest.joblib"
    mule_contract_dst = mule_model_dir / "feature_contract.json"
    ato_model_dst = ato_model_dir / "xgboost_improved_fraud_model.json"
    ato_features_dst = ato_model_dir / "feature_names.json"
    ato_report_dst = ato_model_dir / "improved_xgboost_final_report.json"
    ato_cats_dst = ato_model_dir / "display_categories.json"

    shutil.copy2(APP_FL_MODEL_SRC, app_model_dst)
    shutil.copy2(APP_SCHEMA_SRC, app_schema_dst)
    shutil.copy2(NPA_FL_MODEL_SRC, npa_model_dst)
    shutil.copy2(NPA_PREP_SRC, npa_prep_dst)
    shutil.copy2(MULE_MODEL_SRC, mule_model_dst)
    shutil.copy2(MULE_CONTRACT_SRC, mule_contract_dst)
    shutil.copy2(ATO_MODEL_SRC, ato_model_dst)
    shutil.copy2(ATO_FEATURES_SRC, ato_features_dst)
    shutil.copy2(ATO_REPORT_SRC, ato_report_dst)

    # Extract lightweight low-cardinality categorical vocabularies for readable SHAP display
    ato_meta = json.loads(ATO_METADATA_SRC.read_text(encoding="utf-8"))
    ato_cat_cols: List[str] = list(ato_meta.get("categorical_columns", []))
    ato_display_cats: Dict[str, List[str]] = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ato_enc = joblib.load(ATO_ENCODER_SRC)
    if hasattr(ato_enc, "categories_"):
        for col, cats in zip(ato_cat_cols, ato_enc.categories_):
            if len(cats) <= 50:
                ato_display_cats[col] = [str(c) for c in cats]
    ato_cats_dst.write_text(json.dumps(ato_display_cats, indent=2) + "\n", encoding="utf-8")

    app_booster = lgb.Booster(model_file=str(app_model_dst))
    npa_booster = lgb.Booster(model_file=str(npa_model_dst))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        mule_rf = joblib.load(mule_model_dst)
    mule_rf.n_jobs = 1
    mule_contract = json.loads(mule_contract_dst.read_text(encoding="utf-8"))

    ato_xgb = xgb.XGBClassifier()
    ato_xgb.load_model(str(ato_model_dst))
    ato_report = json.loads(ato_report_dst.read_text(encoding="utf-8"))
    ato_features: List[str] = list(json.loads(ato_features_dst.read_text(encoding="utf-8")))
    ato_threshold: float = float(ato_report.get("selected_threshold_from_validation", 0.498))
    ato_active_trees: int = int(getattr(ato_xgb, "best_iteration", 11)) + 1

    app_features: List[str] = list(app_booster.feature_name())
    npa_features: List[str] = list(npa_booster.feature_name())
    mule_features: List[str] = list(mule_contract["feature_order"])
    mule_threshold: float = float(mule_contract["decision_threshold"])
    npa_prep = json.loads(npa_prep_dst.read_text(encoding="utf-8"))
    npa_cat_classes: Dict[str, List[str]] = npa_prep.get("category_classes", {})

    assert len(app_features) == 39, f"Expected 39 APP features, got {len(app_features)}"
    assert len(npa_features) == 35, f"Expected 35 NPA features, got {len(npa_features)}"
    assert len(mule_features) == 29, f"Expected 29 MULE features, got {len(mule_features)}"
    assert len(ato_features) == 34, f"Expected 34 ATO features, got {len(ato_features)}"
    assert set(app_features).isdisjoint(set(npa_features)), "APP and NPA feature sets must be completely disjoint"
    assert set(app_features).isdisjoint(set(mule_features)), "APP and MULE feature sets must be completely disjoint"
    assert set(npa_features).isdisjoint(set(mule_features)), "NPA and MULE feature sets must be completely disjoint"
    assert set(ato_features) != set(app_features) and set(ato_features) != set(npa_features) and set(ato_features) != set(mule_features)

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
            "MULE": {
                "model_version": "SAFARI_MULE_RF_v1",
                "algorithm": "Random Forest Classifier (400 trees, balanced_subsample, AMLSim 2018 holdout)",
                "model_path": "models/fl/safari_mule_rf_v1/safari_random_forest.joblib",
                "contract_path": "models/fl/safari_mule_rf_v1/feature_contract.json",
                "model_sha256": _sha256(mule_model_dst),
                "num_trees": int(getattr(mule_rf, "n_estimators", 400)),
                "feature_count": len(mule_features),
                "feature_schema_id": "mule_account_29_v1",
                "trained_features": mule_features,
                "operating_threshold": mule_threshold,
                "threshold_description": "F1/precision-optimized holdout operating threshold (0.22; synthetic AMLSim labels)",
                "label_provenance": "SYNTHETIC_AMLSIM_2018_HOLDOUT",
            },
            "ATO": {
                "model_version": "SAFARI_ATO_XGB_v2",
                "algorithm": "Improved XGBoost Classifier (12 active trees at best_iteration=11, 34 behavioral features)",
                "model_path": "models/fl/safari_ato_xgb_v2/xgboost_improved_fraud_model.json",
                "features_path": "models/fl/safari_ato_xgb_v2/feature_names.json",
                "model_sha256": _sha256(ato_model_dst),
                "num_trees": ato_active_trees,
                "feature_count": len(ato_features),
                "feature_schema_id": "ato_behavioral_34_v2",
                "trained_features": ato_features,
                "operating_threshold": ato_threshold,
                "threshold_description": "Validation-selected high-recall operating threshold (0.498; chronological 15% holdout)",
                "label_provenance": "CHRONOLOGICAL_TEST_SPLIT_X_TEST",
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

    # 4. Sample 1,000 preprocessed MULE rows strictly from 2018_temporal_holdout (zero dev rows, label-free)
    df_mule_all = pd.read_csv(MULE_DATASET_SRC, compression="gzip")
    df_mule = df_mule_all[df_mule_all["dataset_split"] == "2018_temporal_holdout"].reset_index(drop=True)
    X_mule = df_mule[mule_features].astype(float)
    assert int(X_mule.isna().sum().sum()) == 0, "Mule holdout features must have zero NaNs"
    mule_probs = np.asarray(mule_rf.predict_proba(X_mule)[:, 1], dtype=float)

    high_mule_idx = np.where(mule_probs >= mule_threshold)[0]
    med_mule_idx = np.where((mule_probs >= 0.05) & (mule_probs < mule_threshold))[0]
    low_mule_idx = np.where(mule_probs < 0.05)[0]

    pick_mule_high = rng.choice(high_mule_idx, size=min(180, len(high_mule_idx)), replace=False)
    pick_mule_med = rng.choice(med_mule_idx, size=min(120, len(med_mule_idx)), replace=False)
    pick_mule_low = rng.choice(low_mule_idx, size=1000 - len(pick_mule_high) - len(pick_mule_med), replace=False)
    selected_mule_idx = np.concatenate([pick_mule_high, pick_mule_med, pick_mule_low])
    rng.shuffle(selected_mule_idx)

    # 5. Sample 1,000 preprocessed ATO rows strictly from chronological X_test.npy (final 15% holdout, label-free)
    X_ato_mmap = np.load(ATO_X_TEST_SRC, mmap_mode="r")
    # Uniformly stride 30,000 candidates across all 750,000 test rows for fast stratified score-band sampling
    ato_cand_idx = np.linspace(0, len(X_ato_mmap) - 1, 30000, dtype=int)
    X_ato_cand = np.array(X_ato_mmap[ato_cand_idx], dtype=np.float32)
    assert not (np.isnan(X_ato_cand).any() or np.isinf(X_ato_cand).any()), "ATO X_test candidates must be finite"
    ato_probs = np.asarray(ato_xgb.predict_proba(X_ato_cand)[:, 1], dtype=float)

    crit_ato_pos = np.where(ato_probs >= 0.525)[0]
    high_ato_pos = np.where((ato_probs >= ato_threshold) & (ato_probs < 0.525))[0]
    low_ato_pos = np.where(ato_probs < ato_threshold)[0]

    pick_ato_crit = rng.choice(crit_ato_pos, size=min(200, len(crit_ato_pos)), replace=False)
    pick_ato_high = rng.choice(high_ato_pos, size=min(300, len(high_ato_pos)), replace=False)
    pick_ato_low = rng.choice(low_ato_pos, size=1000 - len(pick_ato_crit) - len(pick_ato_high), replace=False)
    selected_ato_local = np.concatenate([pick_ato_crit, pick_ato_high, pick_ato_low])
    rng.shuffle(selected_ato_local)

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

    mule_records: List[Dict[str, Any]] = []
    for idx in selected_mule_idx:
        row = df_mule.iloc[int(idx)]
        acct_key = int(row["account_key"])
        feats = {col: float(_clean_val(row[col])) for col in mule_features}
        assert not (set(feats.keys()) & PROHIBITED_LABELS)
        mule_records.append(
            {
                "record_id": f"MULE_ROW_{acct_key:06d}",
                "domain": "MULE",
                "event_type": "account.mule_snapshot",
                "entity_id": f"ACCT-MULE-{acct_key:06d}",
                "bank_id": banks[acct_key % 3],
                "source": "unified_stream:MULE_2018_holdout_amlsim",
                "feature_schema_id": "mule_account_29_v1",
                "model_features": feats,
            }
        )

    ato_records: List[Dict[str, Any]] = []
    for local_pos in selected_ato_local:
        orig_idx = int(ato_cand_idx[int(local_pos)])
        row_vals = X_ato_cand[int(local_pos)]
        feats = {col: round(float(val), 6) for col, val in zip(ato_features, row_vals)}
        assert not (set(feats.keys()) & PROHIBITED_LABELS)
        ato_records.append(
            {
                "record_id": f"ATO_ROW_{orig_idx:06d}",
                "domain": "ATO",
                "event_type": "session.ato_activity",
                "entity_id": f"USR-ATO-{orig_idx:06d}",
                "bank_id": banks[orig_idx % 3],
                "source": "unified_stream:ATO_X_test_holdout",
                "feature_schema_id": "ato_behavioral_34_v2",
                "model_features": feats,
            }
        )

    # Interleave APP, NPA, MULE, and ATO deterministically (1:1:1:1) so every stream slice has all four domains
    unified: List[Dict[str, Any]] = []
    for a, n, m, t in zip(app_records, npa_records, mule_records, ato_records):
        unified.append(a)
        unified.append(n)
        unified.append(m)
        unified.append(t)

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
        "mule_records": len(mule_records),
        "ato_records": len(ato_records),
        "labels_stripped": True,
        "protected_phase_b_test_accessed": False,
        "mule_split_restriction": "2018_temporal_holdout_only",
        "mule_label_provenance": "SYNTHETIC_AMLSIM_2018_HOLDOUT",
        "ato_split_restriction": "chronological_X_test_final_15pct_only",
        "ato_label_provenance": "CHRONOLOGICAL_TEST_SPLIT_X_TEST",
        "sources": {
            "APP": "app_fl/sites_data/cached_splits/global_test.pkl (39 preprocessed features, step 651..743, label-free)",
            "NPA": "scratch/npa_phase_c2_1/results/X_val.joblib (35 preprocessed features, PHASE_B_TEST untouched, label-free)",
            "MULE": "New_Mule_Dataset/safari_consolidated_model_dataset.csv.gz (29 account features, 2018_temporal_holdout only, synthetic AMLSim, label-free)",
            "ATO": "New_ATO_Dataset/New_ATO_Dataset/X_test.npy (34 behavioral/session features, chronological final 15% test split, label-free)",
        },
        "feature_contracts": {
            "APP": {"schema_id": "app_ablated_39_v1", "feature_count": 39, "features": app_features},
            "NPA": {"schema_id": "npa_processed_35_v1", "feature_count": 35, "features": npa_features},
            "MULE": {"schema_id": "mule_account_29_v1", "feature_count": 29, "features": mule_features},
            "ATO": {"schema_id": "ato_behavioral_34_v2", "feature_count": 34, "features": ato_features},
        },
    }
    manifest_path = out_dir / "unified_stream_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(f"Copied APP FL model: {app_model_dst.stat().st_size:,} bytes ({app_booster.num_trees()} trees, 39 features)")
    print(f"Copied NPA FL model: {npa_model_dst.stat().st_size:,} bytes ({npa_booster.num_trees()} trees, 35 features)")
    print(f"Copied MULE RF model: {mule_model_dst.stat().st_size:,} bytes ({getattr(mule_rf, 'n_estimators', 400)} trees, 29 features)")
    print(f"Copied ATO XGB model: {ato_model_dst.stat().st_size:,} bytes ({ato_active_trees} active trees, 34 features)")
    print(
        f"Wrote unified dataset: {jsonl_path.name} ({jsonl_path.stat().st_size:,} bytes, "
        f"{len(unified)} records = {len(app_records)} APP + {len(npa_records)} NPA + "
        f"{len(mule_records)} MULE + {len(ato_records)} ATO)"
    )


if __name__ == "__main__":
    main()
