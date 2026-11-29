"""Reusable local TreeSHAP explanations for SAFARI's active models:
  - APP_FL_HYBRID_R5_v1 (LightGBM FL Booster — native C++ TreeSHAP in raw-margin log-odds)
  - NPA_REF_LGBM_50_R5  (LightGBM FL Booster — native C++ TreeSHAP in raw-margin log-odds)
  - SAFARI_MULE_RF_v1   (RandomForestClassifier — shap.TreeExplainer in probability space)
  - SAFARI_ATO_XGB_v2   (XGBoost Classifier — native C++ TreeSHAP pred_contribs in log-odds)

For merged FedGBDT-Hybrid models where Hessian leaf refitting can leave unvisited leaves with
`leaf_count=0`, builds an in-memory SHAP-only booster copy with strictly consistent positive
bottom-up `leaf_count`/`internal_count` weights (zero change to split thresholds, leaf values,
or predictions — bit-exact prediction parity).
"""

from __future__ import annotations

import math
import threading
import time
from typing import Any, Callable, Dict, List, Optional

import lightgbm as lgb
import numpy as np
import shap
import xgboost as xgb

from backend import app_predictor, ato_predictor, mule_predictor, npa_predictor

_lock = threading.Lock()
_app_explainer: Optional[Any] = None
_app_init_error: Optional[str] = None
_npa_explainer: Optional[Any] = None
_npa_init_error: Optional[str] = None
_mule_explainer: Optional[Any] = None
_mule_init_error: Optional[str] = None
_ato_explainer: Optional[Any] = None
_ato_init_error: Optional[str] = None


def _json_value(value: Any) -> Any:
    if isinstance(value, np.generic):
        return value.item()
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _unavailable(status: str, message: str) -> Dict[str, Any]:
    return {
        "status": status,
        "message": message,
        "model_output_space": None,
        "base_value": None,
        "explained_output": None,
        "explained_probability": None,
        "additivity_error": None,
        "latency_ms": 0.0,
        "features": [],
        "top_increasing": [],
        "top_decreasing": [],
    }


def _rebalance_tree_covers_for_shap(booster: lgb.Booster) -> lgb.Booster:
    """Return an in-memory Booster copy with consistent positive leaf/internal counts for TreeSHAP.

    Recomputes exact `tree_sizes=` byte offsets required by LightGBM's text model loader.
    Does NOT alter split features, thresholds, categorical decisions, or leaf values.
    """
    lines = booster.model_to_string().splitlines()
    header_lines: List[str] = []
    tree_blocks: List[str] = []
    footer_lines: List[str] = []

    i = 0
    n = len(lines)
    # 1. Read header up to first Tree=
    while i < n and not lines[i].startswith("Tree="):
        if not lines[i].startswith("tree_sizes="):
            header_lines.append(lines[i])
        i += 1
    # Strip trailing blank lines in header
    while header_lines and header_lines[-1].strip() == "":
        header_lines.pop()

    # 2. Read each Tree=k block
    while i < n and lines[i].startswith("Tree="):
        block: List[str] = []
        while i < n and lines[i].strip() != "":
            block.append(lines[i])
            i += 1
        while i < n and lines[i].strip() == "":
            i += 1

        kv: Dict[str, str] = {}
        for line in block:
            if "=" in line:
                k, v = line.split("=", 1)
                kv[k] = v

        if "left_child" in kv and "right_child" in kv and "leaf_count" in kv:
            left_children = [int(x) for x in kv["left_child"].split()]
            right_children = [int(x) for x in kv["right_child"].split()]
            leaf_counts = [max(1, int(x)) for x in kv["leaf_count"].split()]
            internal_counts = [0] * len(left_children)

            def _cover(node: int) -> int:
                if node < 0:
                    return leaf_counts[~node]
                total = _cover(left_children[node]) + _cover(right_children[node])
                internal_counts[node] = total
                return total

            if left_children:
                _cover(0)

            repaired: List[str] = []
            for line in block:
                if line.startswith("leaf_count="):
                    repaired.append("leaf_count=" + " ".join(str(x) for x in leaf_counts))
                elif line.startswith("internal_count="):
                    repaired.append("internal_count=" + " ".join(str(x) for x in internal_counts))
                else:
                    repaired.append(line)
            tree_blocks.append("\n".join(repaired) + "\n\n")
        else:
            tree_blocks.append("\n".join(block) + "\n\n")

    # 3. Read remaining footer (end of trees, feature_importances, parameters, etc.)
    footer_lines = lines[i:]
    tree_sizes_line = "tree_sizes=" + " ".join(str(len(tb.encode("utf-8"))) for tb in tree_blocks)
    rebuilt = "\n".join(header_lines + [tree_sizes_line, ""]) + "\n" + "".join(tree_blocks) + "\n".join(footer_lines) + "\n"
    return lgb.Booster(model_str=rebuilt)


class _NativeLGBMTreeShapExplainer:
    """Thin callable wrapper around LightGBM native exact TreeSHAP (`pred_contrib=True`)."""

    def __init__(self, booster: lgb.Booster):
        self.booster = booster

    def __call__(self, X: Any) -> tuple[np.ndarray, float]:
        contrib = np.asarray(self.booster.predict(X, pred_contrib=True), dtype=float)
        row = contrib[0] if contrib.ndim == 2 else contrib.reshape(-1)
        return row[:-1], float(row[-1])


class _SklearnRFTreeShapExplainer:
    """Thin callable wrapper around shap.TreeExplainer for binary RandomForestClassifier (probability space)."""

    def __init__(self, rf_model: Any):
        self.explainer = shap.TreeExplainer(rf_model)

    def __call__(self, X: Any) -> tuple[np.ndarray, float]:
        sv = self.explainer.shap_values(X)
        if isinstance(sv, list):
            pos_sv = np.asarray(sv[1], dtype=float)
            row = pos_sv[0] if pos_sv.ndim == 2 else pos_sv.reshape(-1)
        else:
            arr = np.asarray(sv, dtype=float)
            if arr.ndim == 3:
                row = arr[0, :, 1]
            elif arr.ndim == 2:
                row = arr[0]
            else:
                row = arr.reshape(-1)

        ev = self.explainer.expected_value
        if isinstance(ev, (list, tuple, np.ndarray)):
            ev_arr = np.asarray(ev, dtype=float).reshape(-1)
            base_val = float(ev_arr[1] if len(ev_arr) > 1 else ev_arr[0])
        else:
            base_val = float(ev)
        return row, base_val


class _NativeXGBTreeShapExplainer:
    """Thin callable wrapper around XGBoost native exact TreeSHAP (`pred_contribs=True`) respecting best_iteration."""

    def __init__(self, xgb_model: xgb.XGBClassifier, best_iteration: int):
        self.booster = xgb_model.get_booster()
        self.iteration_range = (0, int(best_iteration) + 1)

    def __call__(self, X: Any) -> tuple[np.ndarray, float]:
        arr = X.to_numpy(dtype=np.float32) if hasattr(X, "to_numpy") else np.asarray(X, dtype=np.float32)
        dm = xgb.DMatrix(arr)
        contrib = np.asarray(
            self.booster.predict(dm, pred_contribs=True, iteration_range=self.iteration_range),
            dtype=float,
        )
        row = contrib[0] if contrib.ndim == 2 else contrib.reshape(-1)
        return row[:-1], float(row[-1])


def initialize_explainers() -> None:
    """Build reusable TreeSHAP explainers once for APP, NPA, MULE, and ATO models."""
    global _app_explainer, _app_init_error, _npa_explainer, _npa_init_error
    global _mule_explainer, _mule_init_error, _ato_explainer, _ato_init_error
    if (
        (_app_explainer is not None or _app_init_error is not None)
        and (_npa_explainer is not None or _npa_init_error is not None)
        and (_mule_explainer is not None or _mule_init_error is not None)
        and (_ato_explainer is not None or _ato_init_error is not None)
    ):
        return
    with _lock:
        if _app_explainer is None and _app_init_error is None:
            try:
                _app_explainer = _NativeLGBMTreeShapExplainer(_rebalance_tree_covers_for_shap(app_predictor.model))
            except Exception as exc:
                _app_init_error = f"{type(exc).__name__}: {exc}"
        if _npa_explainer is None and _npa_init_error is None:
            try:
                _npa_explainer = _NativeLGBMTreeShapExplainer(_rebalance_tree_covers_for_shap(npa_predictor.model))
            except Exception as exc:
                _npa_init_error = f"{type(exc).__name__}: {exc}"
        if _mule_explainer is None and _mule_init_error is None:
            try:
                _mule_explainer = _SklearnRFTreeShapExplainer(mule_predictor.model)
            except Exception as exc:
                _mule_init_error = f"{type(exc).__name__}: {exc}"
        if _ato_explainer is None and _ato_init_error is None:
            try:
                _ato_explainer = _NativeXGBTreeShapExplainer(ato_predictor.model, ato_predictor.ATO_BEST_ITERATION)
            except Exception as exc:
                _ato_init_error = f"{type(exc).__name__}: {exc}"


def _run_tree_shap(
    explainer: Any,
    init_error: Optional[str],
    detector: str,
    X: Any,
    feature_names: List[str],
    prediction_probability: float,
    display_fn: Optional[Callable[[str, Any], Any]] = None,
    output_space: str = "raw_margin_log_odds",
) -> Dict[str, Any]:
    initialize_explainers()
    if explainer is None:
        return _unavailable("failed", f"{detector} TreeSHAP unavailable: {init_error or 'unknown error'}")

    started = time.perf_counter()
    try:
        contributions, base_value = explainer(X)
        if not np.all(np.isfinite(contributions)) or not math.isfinite(base_value):
            raise ValueError("Non-finite SHAP contribution detected")

        explained_output = float(base_value + float(np.sum(contributions)))
        if output_space == "probability":
            explained_probability = float(explained_output)
            msg = f"Local TreeSHAP probability-space contributions for {detector} Random Forest model."
        elif detector == "ATO":
            explained_probability = float(1.0 / (1.0 + math.exp(-max(-60.0, min(60.0, explained_output)))))
            msg = "Local TreeSHAP raw-margin contributions for ATO XGBoost v2 model."
        else:
            explained_probability = float(1.0 / (1.0 + math.exp(-max(-60.0, min(60.0, explained_output)))))
            msg = f"Local TreeSHAP raw-margin contributions for {detector} FL LightGBM Booster."
        additivity_error = abs(explained_probability - float(prediction_probability))

        feature_rows = []
        for name, contrib in zip(feature_names, contributions, strict=True):
            raw_v = _json_value(X.iloc[0][name])
            disp_v = display_fn(name, raw_v) if display_fn else raw_v
            if isinstance(disp_v, float):
                disp_v = round(disp_v, 4)
            feature_rows.append(
                {
                    "name": name,
                    "value": disp_v,
                    "contribution": round(float(contrib), 6),
                }
            )

        increasing = sorted(
            (r for r in feature_rows if r["contribution"] > 0),
            key=lambda r: r["contribution"],
            reverse=True,
        )[:5]
        decreasing = sorted(
            (r for r in feature_rows if r["contribution"] < 0),
            key=lambda r: r["contribution"],
        )[:5]

        return {
            "status": "success",
            "message": msg,
            "model_output_space": output_space,
            "base_value": round(base_value, 6),
            "explained_output": round(explained_output, 6),
            "explained_probability": round(explained_probability, 6),
            "additivity_error": round(additivity_error, 8),
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
            "features": feature_rows,
            "top_increasing": increasing,
            "top_decreasing": decreasing,
        }
    except Exception as exc:
        return _unavailable("failed", f"{detector} SHAP explanation failed: {type(exc).__name__}: {exc}")


def explain_app(X: Any, prediction_probability: float) -> Dict[str, Any]:
    initialize_explainers()
    return _run_tree_shap(
        _app_explainer,
        _app_init_error,
        "APP",
        X,
        app_predictor.APP_FEATURES,
        prediction_probability,
        output_space="raw_margin_log_odds",
    )


def explain_npa(X: Any, prediction_probability: float) -> Dict[str, Any]:
    initialize_explainers()
    return _run_tree_shap(
        _npa_explainer,
        _npa_init_error,
        "NPA",
        X,
        npa_predictor.NPA_FEATURES,
        prediction_probability,
        display_fn=npa_predictor.display_npa_feature_value,
        output_space="raw_margin_log_odds",
    )


def explain_mule(X: Any, prediction_probability: float) -> Dict[str, Any]:
    initialize_explainers()
    return _run_tree_shap(
        _mule_explainer,
        _mule_init_error,
        "MULE",
        X,
        mule_predictor.MULE_FEATURES,
        prediction_probability,
        output_space="probability",
    )


def explain_ato(X: Any, prediction_probability: float) -> Dict[str, Any]:
    initialize_explainers()
    return _run_tree_shap(
        _ato_explainer,
        _ato_init_error,
        "ATO",
        X,
        ato_predictor.ATO_FEATURES,
        prediction_probability,
        display_fn=ato_predictor.display_ato_feature_value,
        output_space="raw_margin_log_odds",
    )


def explain_detection(detector: str, score_input: Any, prediction_probability: float) -> Dict[str, Any]:
    if detector == "APP":
        return explain_app(score_input, prediction_probability)
    if detector == "NPA":
        return explain_npa(score_input, prediction_probability)
    if detector == "MULE":
        return explain_mule(score_input, prediction_probability)
    if detector == "ATO":
        return explain_ato(score_input, prediction_probability)
    return _unavailable("unsupported_schema", f"SHAP is enabled for active models (APP, NPA, MULE & ATO), not {detector}.")
