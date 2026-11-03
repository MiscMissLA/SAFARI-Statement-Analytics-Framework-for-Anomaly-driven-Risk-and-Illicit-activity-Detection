"""Rule-based event routing and detector invocation."""

import math
import json
import os
import time
from datetime import datetime, timezone

from backend import app_predictor, ato_predictor, npa_predictor
from backend.explainability import explain_detection

DEFAULT_DETECTOR_EVENT_RULES = {
    "payment.initiated": ("APP",),
    "payment.completed": ("APP",),
    "loan.application_submitted": ("NPA",),
    "loan.repayment_posted": ("NPA",),
}


def _load_routing_rules():
    configured = os.getenv("SAFARI_EVENT_ROUTING")
    if not configured:
        return DEFAULT_DETECTOR_EVENT_RULES
    value = json.loads(configured)
    if not isinstance(value, dict):
        raise ValueError("SAFARI_EVENT_ROUTING must be a JSON object")
    rules = {}
    for event_type, detectors in value.items():
        if event_type not in DEFAULT_DETECTOR_EVENT_RULES:
            raise ValueError(f"Unsupported event type in SAFARI_EVENT_ROUTING: {event_type}")
        if not isinstance(detectors, list) or any(name not in {"APP", "ATO", "NPA"} for name in detectors):
            raise ValueError(f"Invalid detector list for {event_type}")
        rules[event_type] = tuple(dict.fromkeys(detectors))
    return rules


DETECTOR_EVENT_RULES = _load_routing_rules()
MODEL_VERSIONS = {
    "APP": "model_ablated.pkl",
    "ATO": "xgboost_improved_fraud_model.json",
    "NPA": "safari_npa_xgboost_35_features.pkl",
}
PREDICTORS = {"APP": app_predictor, "ATO": ato_predictor, "NPA": npa_predictor}


def risk_level(probability):
    if probability >= 0.95:
        return "CRITICAL"
    if probability >= 0.80:
        return "HIGH"
    if probability >= 0.65:
        return "MEDIUM"
    return "LOW"


def detectors_for_event(event):
    payload = event["payload"]
    detectors = list(DETECTOR_EVENT_RULES.get(event["event_type"], ()))
    # A payment only invokes ATO when the event also carries explicit account
    # activity context. Ordinary payments are never sent to NPA or ATO.
    if event["event_type"].startswith("payment.") and payload.get("account_activity_context") is not None:
        detectors.append("ATO")
    replay_detector = payload.get("replay_detector")
    if replay_detector:
        if replay_detector not in detectors:
            raise ValueError(f"Replay detector {replay_detector!r} is not applicable to {event['event_type']}")
        return [replay_detector]
    return detectors


def _insufficient(detector, reason, missing=None):
    return {"detector": detector, "status": "insufficient_features",
            "invoked": False,
            "probability": None, "predicted_class": None, "risk_level": None,
            "model_version": MODEL_VERSIONS[detector],
            "processing_timestamp": datetime.now(timezone.utc).isoformat(),
            "latency_ms": 0.0, "explanation": reason,
            "explainability": {"status": "not_run", "message": "Model input was incomplete."},
            "missing_features": missing or []}


def _skipped(detector, event_type):
    return {"detector": detector, "status": "skipped", "invoked": False,
            "probability": None, "predicted_class": None, "risk_level": None,
            "model_version": MODEL_VERSIONS[detector],
            "processing_timestamp": datetime.now(timezone.utc).isoformat(),
            "latency_ms": 0.0,
            "explanation": f"Not applicable to {event_type} under the configured routing rules; model was not invoked.",
            "explainability": {"status": "not_run", "message": "Model was not applicable to this event."},
            "missing_features": []}


def _score(detector, event):
    payload = event["payload"]
    ato_context = payload.get("account_activity_context", {})
    if not isinstance(ato_context, dict):
        ato_context = {}
    predictor = PREDICTORS[detector]
    model_features = payload.get("model_features")
    if detector == "APP":
        required = app_predictor.APP_FEATURES
        if not isinstance(model_features, dict):
            return _insufficient(detector,
                "APP requires model_features from the saved 39-feature preprocessing pipeline.", required)
        if payload.get("feature_schema_id") != "app_ablated_39_v1":
            return _insufficient(detector,
                "APP feature schema is unknown; expected app_ablated_39_v1.",
                ["payload.feature_schema_id"])
        missing = [name for name in required if name not in model_features]
        if missing:
            return _insufficient(detector, "APP event is missing required model features.", missing)
        invalid_categories = [name for name, categories in app_predictor.APP_CATEGORY_MAP.items()
                              if not isinstance(model_features[name], str)
                              or model_features[name] not in categories]
        if invalid_categories:
            return _insufficient(detector, "APP event has missing or unknown categorical values.",
                                 invalid_categories)
        score_input = predictor.prepare_app_input(model_features)
        scorer = predictor.score_app_input
    elif detector == "ATO":
        if event["event_type"].startswith("payment."):
            model_features = ato_context.get("model_features")
            feature_schema_id = ato_context.get("feature_schema_id")
        else:
            feature_schema_id = payload.get("feature_schema_id")
        if not isinstance(model_features, list):
            return _insufficient(detector,
                "ATO requires the ordered 34-feature model-ready vector; raw login fields are not that vector.",
                ["payload.model_features (34 ordered values)"])
        if feature_schema_id != "ato_X_test_v1":
            return _insufficient(detector,
                "ATO feature order is unknown; feature_schema_id must be ato_X_test_v1.",
                ["payload.feature_schema_id"])
        if len(model_features) != 34:
            return _insufficient(detector, f"ATO requires 34 features; received {len(model_features)}.")
        try:
            if not all(math.isfinite(float(value)) for value in model_features):
                raise ValueError("non-finite feature")
        except (TypeError, ValueError):
            return _insufficient(detector, "ATO model features must all be finite numeric values.")
        score_input = model_features
        scorer = predictor.score_ato_row
    else:
        required = npa_predictor.NPA_FEATURES
        if not isinstance(model_features, dict):
            return _insufficient(detector,
                "NPA requires borrower/loan context transformed to the saved 35-feature schema.", required)
        if payload.get("feature_schema_id") != "npa_processed_35_v1":
            return _insufficient(detector,
                "NPA feature schema is unknown; expected npa_processed_35_v1.",
                ["payload.feature_schema_id"])
        missing = [name for name in required if name not in model_features]
        if missing:
            return _insufficient(detector, "NPA event is missing required model features.", missing)
        invalid_categories = []
        for name, categories in npa_predictor.NPA_CATEGORY_MAPS.items():
            value = model_features[name]
            if not isinstance(value, str) or value not in categories:
                invalid_categories.append(name)
        if invalid_categories:
            return _insufficient(detector, "NPA event has missing or unknown categorical values.",
                                 invalid_categories)
        score_input = predictor.prepare_npa_input(model_features)
        scorer = predictor.score_npa_input

    started = time.perf_counter()
    try:
        prediction = scorer(score_input)
        probability = float(prediction["probability"])
        if not math.isfinite(probability) or not 0 <= probability <= 1:
            raise ValueError("Model returned a probability outside [0, 1]")
        explanation = "Risk score from the saved model; this is not a confirmed fraud finding."
        explainability = explain_detection(detector, score_input, probability)
        return {"detector": detector, "status": "success", "invoked": True,
                "probability": probability,
                "predicted_class": int(prediction["prediction"]),
                "risk_level": risk_level(probability), "model_version": MODEL_VERSIONS[detector],
                "processing_timestamp": datetime.now(timezone.utc).isoformat(),
                "latency_ms": round((time.perf_counter() - started) * 1000, 3),
                "explanation": explanation,
                "explainability": explainability,
                "missing_features": []}
    except Exception as exc:
        return {"detector": detector, "status": "failed", "invoked": True,
                "probability": None,
                "predicted_class": None, "risk_level": None,
                "model_version": MODEL_VERSIONS[detector],
                "processing_timestamp": datetime.now(timezone.utc).isoformat(),
                "latency_ms": round((time.perf_counter() - started) * 1000, 3),
                "explanation": f"{type(exc).__name__}: {exc}",
                "explainability": {"status": "not_run", "message": "Prediction failed before explanation."},
                "missing_features": []}


def process_event(event):
    started = time.perf_counter()
    applicable = detectors_for_event(event)
    results = [(_score(name, event) if name in applicable else _skipped(name, event["event_type"]))
               for name in ("APP", "ATO", "NPA")]
    total_latency = round((time.perf_counter() - started) * 1000, 3)
    return {"event": event, "detections": results, "applicable_detectors": applicable,
            "invoked_detectors": [item["detector"] for item in results if item["invoked"]],
            "processing_latency_ms": total_latency,
            "processed_at": datetime.now(timezone.utc).isoformat(),
            "simulated_data": event["simulated_data"]}
