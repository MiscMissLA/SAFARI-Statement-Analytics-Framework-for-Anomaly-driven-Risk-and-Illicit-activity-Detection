"""Feature-Signature Matching Router & Detector Orchestrator
(APP_FL_HYBRID_R5_v1, NPA_REF_LGBM_50_R5, SAFARI_MULE_RF_v1, and SAFARI_ATO_XGB_v2).

Routing invariant:
  Every incoming stream entry's `model_features` dictionary is validated against the EXACT
  trained feature list of each active model:
    - APP_FL_HYBRID_R5_v1: 39 trained PaySim features + categorical vocabularies
    - NPA_REF_LGBM_50_R5:  35 trained Home Credit features + categorical vocabularies
    - SAFARI_MULE_RF_v1:   29 trained AMLSim account-level numeric features (zero missing/NaN)
    - SAFARI_ATO_XGB_v2:   34 trained behavioral/session numeric features (zero missing/NaN)
  ONLY the model whose trained features match the incoming entry 100% (zero missing,
  zero unexpected features, and valid values) is invoked. Any non-matching model is
  deterministically skipped with a full feature-match audit report.
"""

from __future__ import annotations

import math
import time
from datetime import datetime, timezone
from typing import Any, Dict, List

from backend import app_predictor, ato_predictor, mule_predictor, npa_predictor
from backend.explainability import explain_detection

ACTIVE_FL_MODELS = ("APP", "NPA", "MULE", "ATO")

DEFAULT_DETECTOR_EVENT_RULES = {
    "payment.initiated": ("APP",),
    "payment.completed": ("APP",),
    "loan.application_submitted": ("NPA",),
    "loan.repayment_posted": ("NPA",),
    "account.mule_snapshot": ("MULE",),
    "session.ato_activity": ("ATO",),
}

MODEL_REGISTRY: Dict[str, Dict[str, Any]] = {
    "APP": {
        "model_version": app_predictor.MODEL_VERSION,
        "feature_schema_id": app_predictor.FEATURE_SCHEMA_ID,
        "trained_features": app_predictor.APP_FEATURES,
        "trained_feature_set": app_predictor.APP_FEATURE_SET,
        "operating_threshold": app_predictor.OPERATING_THRESHOLD,
        "num_trees": app_predictor.APP_NUM_TREES,
    },
    "NPA": {
        "model_version": npa_predictor.MODEL_VERSION,
        "feature_schema_id": npa_predictor.FEATURE_SCHEMA_ID,
        "trained_features": npa_predictor.NPA_FEATURES,
        "trained_feature_set": npa_predictor.NPA_FEATURE_SET,
        "operating_threshold": npa_predictor.OPERATING_THRESHOLD,
        "num_trees": npa_predictor.NPA_NUM_TREES,
    },
    "MULE": {
        "model_version": mule_predictor.MODEL_VERSION,
        "feature_schema_id": mule_predictor.FEATURE_SCHEMA_ID,
        "trained_features": mule_predictor.MULE_FEATURES,
        "trained_feature_set": mule_predictor.MULE_FEATURE_SET,
        "operating_threshold": mule_predictor.OPERATING_THRESHOLD,
        "num_trees": mule_predictor.MULE_NUM_TREES,
    },
    "ATO": {
        "model_version": ato_predictor.MODEL_VERSION,
        "feature_schema_id": ato_predictor.FEATURE_SCHEMA_ID,
        "trained_features": ato_predictor.ATO_FEATURES,
        "trained_feature_set": ato_predictor.ATO_FEATURE_SET,
        "operating_threshold": ato_predictor.OPERATING_THRESHOLD,
        "num_trees": ato_predictor.ATO_NUM_TREES,
    },
}

MODEL_VERSIONS = {k: v["model_version"] for k, v in MODEL_REGISTRY.items()}


def inspect_feature_match(detector: str, model_features: Any) -> Dict[str, Any]:
    """Compare an incoming entry's features strictly against the model's trained Booster feature names."""
    meta = MODEL_REGISTRY[detector]
    expected_list: List[str] = meta["trained_features"]
    expected_set = meta["trained_feature_set"]

    if not isinstance(model_features, dict) or not model_features:
        return {
            "detector": detector,
            "model_version": meta["model_version"],
            "expected_count": len(expected_list),
            "incoming_count": 0,
            "matched_count": 0,
            "match_ratio": 0.0,
            "exact_feature_match": False,
            "categories_valid": False,
            "eligible": False,
            "missing_features": list(expected_list),
            "unexpected_features": [],
            "invalid_categories": [],
            "reason": f"{detector} requires a dictionary containing all {len(expected_list)} trained features.",
        }

    incoming_keys = set(model_features.keys())
    matched = incoming_keys & expected_set
    missing = [f for f in expected_list if f not in incoming_keys]
    unexpected = sorted(incoming_keys - expected_set)
    exact_names = len(missing) == 0 and len(unexpected) == 0

    invalid_cats: List[str] = []
    if exact_names:
        if detector == "APP":
            for col, cats in app_predictor.APP_CATEGORY_MAP.items():
                val = model_features.get(col)
                if not isinstance(val, str) or val not in cats:
                    invalid_cats.append(col)
        elif detector == "NPA":
            for col in npa_predictor.NPA_CATEGORICAL_FEATURES:
                if not npa_predictor.validate_npa_category_value(col, model_features.get(col)):
                    invalid_cats.append(col)
        elif detector == "MULE":
            for col in mule_predictor.MULE_FEATURES:
                if not mule_predictor.validate_mule_feature_value(model_features.get(col)):
                    invalid_cats.append(col)
        elif detector == "ATO":
            for col in ato_predictor.ATO_FEATURES:
                if not ato_predictor.validate_ato_feature_value(model_features.get(col)):
                    invalid_cats.append(col)

    categories_valid = exact_names and len(invalid_cats) == 0
    eligible = exact_names and categories_valid

    if eligible:
        reason = (
            f"Exact feature-signature match ({len(matched)}/{len(expected_list)} trained features verified) "
            f"→ routed to {meta['model_version']}."
        )
    elif len(matched) == 0:
        reason = (
            f"Disjoint feature signature ({len(matched)}/{len(expected_list)} trained features matched); "
            f"{meta['model_version']} skipped."
        )
    elif missing or unexpected:
        reason = (
            f"Feature contract mismatch ({len(matched)}/{len(expected_list)} matched; "
            f"{len(missing)} missing, {len(unexpected)} unexpected); model not invoked."
        )
    else:
        reason = f"Invalid categorical value(s) in {invalid_cats}; {meta['model_version']} abstained."

    return {
        "detector": detector,
        "model_version": meta["model_version"],
        "expected_count": len(expected_list),
        "incoming_count": len(incoming_keys),
        "matched_count": len(matched),
        "match_ratio": round(len(matched) / len(expected_list), 4),
        "exact_feature_match": exact_names,
        "categories_valid": categories_valid,
        "eligible": eligible,
        "missing_features": missing,
        "unexpected_features": unexpected,
        "invalid_categories": invalid_cats,
        "reason": reason,
    }


def match_event_to_models(event: Dict[str, Any]) -> Dict[str, Any]:
    """Determine which FL model(s) match the incoming event's feature signature."""
    payload = event.get("payload") or {}
    model_features = payload.get("model_features")
    per_model = {det: inspect_feature_match(det, model_features) for det in ACTIVE_FL_MODELS}
    matched_models = [det for det in ACTIVE_FL_MODELS if per_model[det]["eligible"]]

    # Guard against conflicting explicit replay_detector tags if present
    replay_hint = payload.get("replay_detector")
    if replay_hint and replay_hint in ACTIVE_FL_MODELS and matched_models and replay_hint not in matched_models:
        raise ValueError(
            f"Feature-signature conflict: payload claims replay_detector={replay_hint!r} "
            f"but features match {matched_models}."
        )

    summary = " · ".join(
        f"{det} {'MATCHED' if per_model[det]['eligible'] else 'skipped'} "
        f"({per_model[det]['matched_count']}/{per_model[det]['expected_count']})"
        for det in ACTIVE_FL_MODELS
    )
    return {
        "matched_models": matched_models,
        "per_model": per_model,
        "routing_summary": summary,
    }


def detectors_for_event(event: Dict[str, Any]) -> List[str]:
    """Return models selected strictly by trained feature-signature matching (falling back to event_type when features absent)."""
    match = match_event_to_models(event)
    if match["matched_models"]:
        return match["matched_models"]
    return list(DEFAULT_DETECTOR_EVENT_RULES.get(event["event_type"], ()))


def _abstained_result(detector: str, status: str, match_info: Dict[str, Any]) -> Dict[str, Any]:
    missing = match_info.get("invalid_categories") or match_info.get("missing_features") or []
    return {
        "detector": detector,
        "status": status,
        "invoked": False,
        "probability": None,
        "predicted_class": None,
        "risk_level": None,
        "threshold": MODEL_REGISTRY[detector]["operating_threshold"],
        "model_version": MODEL_REGISTRY[detector]["model_version"],
        "processing_timestamp": datetime.now(timezone.utc).isoformat(),
        "latency_ms": 0.0,
        "explanation": match_info["reason"],
        "feature_match": match_info,
        "explainability": {"status": "not_run", "message": match_info["reason"]},
        "missing_features": missing,
    }


def _score_matched_model(detector: str, event: Dict[str, Any], match_info: Dict[str, Any]) -> Dict[str, Any]:
    payload = event["payload"]
    model_features = payload["model_features"]
    started = time.perf_counter()
    try:
        if detector == "APP":
            score_input = app_predictor.prepare_app_input(model_features)
            scored = app_predictor.score_app_input(score_input)
            prob = float(scored["probability"])
            risk = app_predictor.app_risk_level(prob)
        elif detector == "NPA":
            score_input = npa_predictor.prepare_npa_input(model_features)
            scored = npa_predictor.score_npa_input(score_input)
            prob = float(scored["probability"])
            risk = npa_predictor.npa_risk_level(prob)
        elif detector == "MULE":
            score_input = mule_predictor.prepare_mule_input(model_features)
            scored = mule_predictor.score_mule_input(score_input)
            prob = float(scored["probability"])
            risk = mule_predictor.mule_risk_level(prob)
        elif detector == "ATO":
            score_input = ato_predictor.prepare_ato_input(model_features)
            scored = ato_predictor.score_ato_input(score_input)
            prob = float(scored["probability"])
            risk = ato_predictor.ato_risk_level(prob)
        else:
            raise ValueError(f"Unsupported detector: {detector!r}")

        if not math.isfinite(prob) or not 0.0 <= prob <= 1.0:
            raise ValueError(f"Model returned invalid probability: {prob}")

        explainability = explain_detection(detector, score_input, prob)
        return {
            "detector": detector,
            "status": "success",
            "invoked": True,
            "probability": round(prob, 6),
            "predicted_class": int(scored["prediction"]),
            "risk_level": risk,
            "threshold": float(scored["threshold"]),
            "model_version": str(scored["model_version"]),
            "processing_timestamp": datetime.now(timezone.utc).isoformat(),
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
            "explanation": (
                f"Scored by {scored['model_version']} after exact {match_info['matched_count']}/"
                f"{match_info['expected_count']} feature-contract match (calibrated threshold {scored['threshold']:.6f})."
            ),
            "feature_match": match_info,
            "explainability": explainability,
            "missing_features": [],
        }
    except Exception as exc:
        return {
            "detector": detector,
            "status": "failed",
            "invoked": True,
            "probability": None,
            "predicted_class": None,
            "risk_level": None,
            "threshold": MODEL_REGISTRY[detector]["operating_threshold"],
            "model_version": MODEL_REGISTRY[detector]["model_version"],
            "processing_timestamp": datetime.now(timezone.utc).isoformat(),
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
            "explanation": f"{type(exc).__name__}: {exc}",
            "feature_match": match_info,
            "explainability": {"status": "not_run", "message": "Prediction failed before explanation."},
            "missing_features": [],
        }


def process_event(event: Dict[str, Any]) -> Dict[str, Any]:
    """Route incoming event strictly via trained feature-signature matching and invoke ONLY the matching FL model."""
    started = time.perf_counter()
    match_report = match_event_to_models(event)
    matched_models = match_report["matched_models"]
    per_model = match_report["per_model"]
    fallback_expected = set(DEFAULT_DETECTOR_EVENT_RULES.get(event["event_type"], ()))

    detections: List[Dict[str, Any]] = []
    for det in ACTIVE_FL_MODELS:
        m_info = per_model[det]
        if det in matched_models:
            detections.append(_score_matched_model(det, event, m_info))
        elif not matched_models and (det in fallback_expected or m_info["matched_count"] > 0):
            detections.append(_abstained_result(det, "insufficient_features", m_info))
        else:
            detections.append(_abstained_result(det, "skipped", m_info))

    total_latency = round((time.perf_counter() - started) * 1000, 3)
    return {
        "event": event,
        "detections": detections,
        "applicable_detectors": matched_models if matched_models else list(fallback_expected),
        "invoked_detectors": [d["detector"] for d in detections if d["invoked"]],
        "feature_routing": {
            "matched_models": matched_models,
            "routing_summary": match_report["routing_summary"],
            "per_model": {
                det: {
                    "matched_count": per_model[det]["matched_count"],
                    "expected_count": per_model[det]["expected_count"],
                    "exact_feature_match": per_model[det]["exact_feature_match"],
                    "eligible": per_model[det]["eligible"],
                }
                for det in ACTIVE_FL_MODELS
            },
        },
        "processing_latency_ms": total_latency,
        "processed_at": datetime.now(timezone.utc).isoformat(),
        "simulated_data": event["simulated_data"],
    }
