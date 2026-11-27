from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi import WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from backend.npa_predictor import simulate_npa
from backend.app_predictor import simulate_app
from backend.ato_predictor import simulate_ato
from backend.fl_governance_router import fl_governance_router
# ============================================================
# SAFARI BACKEND
# ============================================================

app = FastAPI(
    title="SAFARI",
    description="Fraud Risk Detection Backend",
    version="1.0.0"
)


@app.on_event("startup")
def initialize_explainability():
    """Build reusable SHAP explainers before the first event is consumed."""
    from backend.explainability import initialize_explainers
    initialize_explainers()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(fl_governance_router)

# Serve the plain HTML dashboard from the same origin as the API. Opening the
# file directly works inconsistently across browsers when it needs HTTP and
# WebSocket connections to the local backend.
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
app.mount("/ui", StaticFiles(directory=FRONTEND_DIR, html=True), name="safari-ui")

# ============================================================
# HOME
# ============================================================

@app.get("/")
def home():

    return {
        "system": "SAFARI",
        "status": "running"
    }


# ============================================================
# NPA SIMULATION
# ============================================================

@app.get("/simulate/npa")
def simulate_npa_endpoint():

    return simulate_npa()
# ============================================================
# APP SIMULATION
# ==============================


@app.get("/simulate/app")
def simulate_app_endpoint():

    return simulate_app()

@app.get("/simulate/ato")
def simulate_ato_endpoint():
    return simulate_ato()

from backend.simulation_router import simulate_event


@app.get("/simulate")
def simulate_event_endpoint():
    return simulate_event()


@app.get("/stream/results")
def stream_results(limit: int = 100):
    from backend.kafka_stream import recent_results
    return recent_results(max(1, min(limit, 500)))


@app.get("/stream/status")
def stream_status_endpoint():
    from backend.kafka_stream import stream_status
    return stream_status()


@app.get("/stream/metrics")
def stream_metrics_endpoint():
    from backend.kafka_stream import stream_metrics
    return stream_metrics()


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
        return {"accepted": True, "event_id": publish_event(event),
                "simulated_data": event["simulated_data"]}
    except EventValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Kafka publish failed: {exc}") from exc


@app.post("/stream/producer/start")
def start_stream_producer(events_per_second: float = 1.0, detector: str = "ALL",
                          interval: float | None = None, event_type: str | None = None):
    from backend.kafka_stream import start_producer
    # Compatibility with the previous ?interval=1&event_type=APP API.
    if event_type is not None:
        detector = event_type.upper()
    if interval is not None:
        events_per_second = 1.0 / max(0.05, interval)
    try:
        started = start_producer(events_per_second, detector)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"started": started, "events_per_second": events_per_second,
            "mode": "dataset_replay", "detector": detector.upper(), "simulated_data": True}


@app.post("/stream/producer/stop")
def stop_stream_producer():
    from backend.kafka_stream import stop_producer
    stop_producer()
    return {"status": "stopping"}


@app.websocket("/ws/events")
async def event_socket(websocket: WebSocket):
    import asyncio
    from collections import deque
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
