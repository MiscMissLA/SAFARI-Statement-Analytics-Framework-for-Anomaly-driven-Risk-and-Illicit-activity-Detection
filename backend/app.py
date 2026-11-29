"""SAFARI Unified Backend — Real-Time Kafka Streaming
(APP_FL_HYBRID_R5_v1, NPA_REF_LGBM_50_R5, SAFARI_MULE_RF_v1, and SAFARI_ATO_XGB_v2),
Feature-Signature Matching Router, SHAP Explainability, Session Analytics, and FL/Verification/Governance APIs.
"""

from __future__ import annotations

import asyncio
from collections import deque
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend import app_predictor, ato_predictor, mule_predictor, npa_predictor
from backend.fl_governance_router import fl_governance_router
from backend.orchestrator import MODEL_REGISTRY
from backend.simulation_router import simulate_event
from backend.unified_stream_data import load_unified_manifest

app = FastAPI(
    title="SAFARI",
    description="Unified Fraud Risk Detection Backend (APP & NPA FL + Mule RF + ATO XGBoost + Kafka Stream + Governance)",
    version="2.2.0",
)


@app.on_event("startup")
def initialize_runtime():
    """Initialize SQLite stream store and reusable SHAP explainers for APP, NPA, MULE, and ATO models."""
    from backend.explainability import initialize_explainers
    from backend.kafka_stream import initialize_db

    initialize_db()
    initialize_explainers()


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(fl_governance_router)

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
app.mount("/ui", StaticFiles(directory=FRONTEND_DIR, html=True), name="safari-ui")


# ============================================================
# HOME & FL MODEL CONTRACTS
# ============================================================
@app.get("/")
def home():
    return {
        "system": "SAFARI",
        "status": "running",
        "active_fl_models": {
            "APP": app_predictor.MODEL_VERSION,
            "NPA": npa_predictor.MODEL_VERSION,
            "MULE": mule_predictor.MODEL_VERSION,
            "ATO": ato_predictor.MODEL_VERSION,
        },
        "ui": "/ui/",
    }


@app.get("/api/v1/stream/models")
def get_active_fl_models():
    manifest = load_unified_manifest()
    return {
        "routing_mode": "EXACT_FEATURE_SIGNATURE_MATCHING",
        "models": {
            det: {
                "model_version": meta["model_version"],
                "feature_schema_id": meta["feature_schema_id"],
                "feature_count": len(meta["trained_features"]),
                "num_trees": meta["num_trees"],
                "operating_threshold": meta["operating_threshold"],
                "trained_features": meta["trained_features"],
            }
            for det, meta in MODEL_REGISTRY.items()
        },
        "unified_dataset": {
            "file": manifest.get("dataset_file"),
            "total_records": manifest.get("total_records", 0),
            "app_records": manifest.get("app_records", 0),
            "npa_records": manifest.get("npa_records", 0),
            "mule_records": manifest.get("mule_records", 0),
            "ato_records": manifest.get("ato_records", 0),
            "labels_stripped": manifest.get("labels_stripped", True),
            "mule_split_restriction": manifest.get("mule_split_restriction"),
            "mule_label_provenance": manifest.get("mule_label_provenance"),
            "ato_split_restriction": manifest.get("ato_split_restriction"),
            "ato_label_provenance": manifest.get("ato_label_provenance"),
        },
    }


# ============================================================
# ONE-OFF SIMULATIONS (APP, NPA, MULE & ATO)
# ============================================================
@app.get("/simulate/npa")
def simulate_npa_endpoint():
    return simulate_event("NPA")


@app.get("/simulate/app")
def simulate_app_endpoint():
    return simulate_event("APP")


@app.get("/simulate/mule")
def simulate_mule_endpoint():
    return simulate_event("MULE")


@app.get("/simulate/ato")
def simulate_ato_endpoint():
    return simulate_event("ATO")


@app.get("/simulate")
def simulate_event_endpoint(detector: Optional[str] = Query(default=None)):
    return simulate_event(detector)


# ============================================================
# KAFKA STREAM & SESSION ANALYTICS ENDPOINTS
# ============================================================
@app.get("/stream/results")
def stream_results(limit: int = 100, session_id: Optional[str] = Query(default=None)):
    from backend.kafka_stream import recent_results

    return recent_results(max(1, min(limit, 500)), session_id=session_id)


@app.get("/stream/status")
def stream_status_endpoint():
    from backend.kafka_stream import stream_status

    return stream_status()


@app.get("/stream/metrics")
def stream_metrics_endpoint():
    from backend.kafka_stream import stream_metrics

    return stream_metrics()


@app.get("/api/v1/stream/sessions")
def list_sessions_endpoint(limit: int = Query(default=25, ge=1, le=100)):
    from backend.kafka_stream import list_stream_sessions

    sessions = list_stream_sessions(limit=limit)
    return {"total": len(sessions), "sessions": sessions}


@app.get("/api/v1/stream/sessions/{session_id}/analytics")
def session_analytics_endpoint(session_id: str, domain: str = Query(default="ALL")):
    from backend.kafka_stream import get_session_analytics

    return get_session_analytics(session_id=session_id, domain=domain)


@app.post("/api/v1/stream/sessions/run-local-batch")
def run_local_session_batch(
    count: int = Query(default=48, ge=4, le=200),
    detector: str = Query(default="ALL"),
    label: Optional[str] = Query(default=None),
):
    """Run a local stream session without Kafka (useful when Docker is offline)."""
    from backend.kafka_stream import run_local_fl_stream_session

    try:
        return run_local_fl_stream_session(count=count, detector=detector, label=label)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/stream/consumer/start")
def start_stream_consumer():
    from backend.kafka_stream import start_consumer

    return {"started": start_consumer(), "status": "running"}


@app.post("/stream/consumer/stop")
def stop_stream_consumer():
    from backend.kafka_stream import stop_consumer

    stop_consumer()
    return {"status": "stopping"}


@app.post("/events")
def publish_business_event(event: dict):
    from backend.event_schema import EventValidationError, validate_event
    from backend.kafka_stream import publish_event

    try:
        validate_event(event)
        return {
            "accepted": True,
            "event_id": publish_event(event),
            "simulated_data": event["simulated_data"],
        }
    except EventValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Kafka publish failed: {exc}") from exc


@app.post("/stream/producer/start")
def start_stream_producer(
    events_per_second: float = 1.0,
    detector: str = "ALL",
    interval: float | None = None,
    event_type: str | None = None,
):
    from backend.kafka_stream import start_producer

    if event_type is not None:
        detector = event_type.upper()
    if interval is not None:
        events_per_second = 1.0 / max(0.05, interval)
    try:
        res = start_producer(events_per_second, detector)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "started": res["started"],
        "session_id": res["session_id"],
        "events_per_second": events_per_second,
        "mode": "unified_app_npa_mule_ato_stream",
        "detector": detector.upper(),
        "simulated_data": True,
    }


@app.post("/stream/producer/stop")
def stop_stream_producer():
    from backend.kafka_stream import stop_producer

    ended_sid = stop_producer()
    return {"status": "stopping", "session_id": ended_sid}


@app.websocket("/ws/events")
async def event_socket(websocket: WebSocket):
    from backend.kafka_stream import recent_results

    await websocket.accept()
    seen = set()
    recent_ids = deque(maxlen=500)
    try:
        while True:
            for result in reversed(recent_results(100)):
                event_id = result.get("event_id") or result.get("event", {}).get("event_id")
                if event_id and event_id not in seen:
                    if len(recent_ids) == recent_ids.maxlen:
                        seen.discard(recent_ids[0])
                    seen.add(event_id)
                    recent_ids.append(event_id)
                    await websocket.send_json(result)
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        return
