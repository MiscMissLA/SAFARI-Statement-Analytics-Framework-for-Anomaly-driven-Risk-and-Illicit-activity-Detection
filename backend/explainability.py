"""Reusable local SHAP explanations for SAFARI detector predictions."""

import math
import threading
import time

import numpy as np

from backend import app_predictor, npa_predictor

try:
    import shap
except ImportError:  # The pipeline must still score if the optional package is absent.
    shap = None


_lock = threading.Lock()
_app_explainer = None
_app_initialization_error = None
_npa_explainer = None
_npa_initialization_error = None


def _json_value(value):
    if isinstance(value, np.generic):
        return value.item()
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _unavailable(status, message):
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


def initialize_explainers():
    """Build verified detector explainers once and reuse them for every event."""
    global _app_explainer, _app_initialization_error, _npa_explainer, _npa_initialization_error
    if (( _app_explainer is not None or _app_initialization_error is not None)
            and (_npa_explainer is not None or _npa_initialization_error is not None)):
        return
    with _lock:
        if shap is None:
            _app_initialization_error = "SHAP is not installed"
            _npa_initialization_error = "SHAP is not installed"
            return
        if _app_explainer is None and _app_initialization_error is None:
            try:
                # The saved APP LightGBM model contains native categorical splits.
                # SHAP 0.51 rejects external background matrices for this model type,
                # so TreeExplainer must use the model's tree-path training distribution.
                _app_explainer = shap.TreeExplainer(
                    app_predictor.model,
                    feature_perturbation="tree_path_dependent",
                    model_output="raw",
                )
            except Exception as exc:  # Keep model scoring independent from SHAP startup.
                _app_initialization_error = f"{type(exc).__name__}: {exc}"
        if _npa_explainer is None and _npa_initialization_error is None:
            try:
                background = npa_predictor.npa_background_sample()
                _npa_explainer = shap.TreeExplainer(
                    npa_predictor.model,
                    data=background,
                    feature_perturbation="interventional",
                    model_output="raw",
                )
            except Exception as exc:  # Never block NPA scoring if SHAP setup fails.
                _npa_initialization_error = f"{type(exc).__name__}: {exc}"


def explain_app(X, prediction_probability):
    """Explain the exact prepared APP DataFrame used for prediction.

    Values are raw-margin SHAP contributions. `explained_probability` is the
    sigmoid of base value plus contributions and is used only for additivity
    validation, not to present SHAP values as percentages.
    """
    initialize_explainers()
    if _app_explainer is None:
        return _unavailable(
            "failed",
            f"APP TreeExplainer is unavailable: {_app_initialization_error or 'unknown initialization error'}",
        )

    started = time.perf_counter()
    try:
        shap_result = _app_explainer(X, check_additivity=True)
        contributions = np.asarray(shap_result.values)[0]
        base_value = float(np.asarray(shap_result.base_values).reshape(-1)[0])
        explained_output = float(base_value + contributions.sum())
        explained_probability = float(1.0 / (1.0 + math.exp(-explained_output)))
        additivity_error = abs(explained_probability - float(prediction_probability))

        feature_rows = [
            {
                "name": name,
                "value": _json_value(X.iloc[0][name]),
                "contribution": float(contribution),
            }
            for name, contribution in zip(app_predictor.APP_FEATURES, contributions, strict=True)
        ]
        increasing = sorted((row for row in feature_rows if row["contribution"] > 0),
                            key=lambda row: row["contribution"], reverse=True)[:5]
        decreasing = sorted((row for row in feature_rows if row["contribution"] < 0),
                            key=lambda row: row["contribution"])[:5]
        return {
            "status": "success",
            "message": (
                "TreeExplainer contributions are in raw-margin (log-odds) space; "
                "they are not percentages."
            ),
            "model_output_space": "raw_margin_log_odds",
            "base_value": base_value,
            "explained_output": explained_output,
            "explained_probability": explained_probability,
            "additivity_error": additivity_error,
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
            "features": feature_rows,
            "top_increasing": increasing,
            "top_decreasing": decreasing,
        }
    except Exception as exc:
        result = _unavailable("failed", f"{type(exc).__name__}: {exc}")
        result["latency_ms"] = round((time.perf_counter() - started) * 1000, 3)
        return result


def explain_npa(X, prediction_probability):
    """Explain the exact verified, encoded 35-column NPA input used to score."""
    initialize_explainers()
    if _npa_explainer is None:
        return _unavailable(
            "failed",
            f"NPA TreeExplainer is unavailable: {_npa_initialization_error or 'unknown initialization error'}",
        )

    started = time.perf_counter()
    try:
        shap_result = _npa_explainer(X, check_additivity=True)
        contributions = np.asarray(shap_result.values)[0]
        base_value = float(np.asarray(shap_result.base_values).reshape(-1)[0])
        explained_output = float(base_value + contributions.sum())
        explained_probability = float(1.0 / (1.0 + math.exp(-explained_output)))
        additivity_error = abs(explained_probability - float(prediction_probability))
        feature_rows = [
            {
                "name": name,
                "value": _json_value(X.iloc[0][name]),
                "contribution": float(contribution),
            }
            for name, contribution in zip(npa_predictor.NPA_FEATURES, contributions, strict=True)
        ]
        increasing = sorted((row for row in feature_rows if row["contribution"] > 0),
                            key=lambda row: row["contribution"], reverse=True)[:5]
        decreasing = sorted((row for row in feature_rows if row["contribution"] < 0),
                            key=lambda row: row["contribution"])[:5]
        return {
            "status": "success",
            "message": (
                "TreeExplainer contributions are in raw-margin (log-odds) space; "
                "they are not percentages. NPA categorical codes match the "
                "training notebook's LabelEncoder ordering."
            ),
            "model_output_space": "raw_margin_log_odds",
            "base_value": base_value,
            "explained_output": explained_output,
            "explained_probability": explained_probability,
            "additivity_error": additivity_error,
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
            "features": feature_rows,
            "top_increasing": increasing,
            "top_decreasing": decreasing,
        }
    except Exception as exc:
        result = _unavailable("failed", f"{type(exc).__name__}: {exc}")
        result["latency_ms"] = round((time.perf_counter() - started) * 1000, 3)
        return result


def explain_detection(detector, prepared_input, prediction_probability):
    """Return a genuine explanation where the input schema is verified."""
    if detector == "APP":
        return explain_app(prepared_input, prediction_probability)
    if detector == "ATO":
        return _unavailable(
            "unsupported_schema",
            "ATO SHAP is disabled: the saved 34-column artifact has no verified original feature names or encoder.",
        )
    if detector == "NPA":
        return explain_npa(prepared_input, prediction_probability)
    return _unavailable("unsupported_detector", f"No SHAP service is configured for {detector}.")
