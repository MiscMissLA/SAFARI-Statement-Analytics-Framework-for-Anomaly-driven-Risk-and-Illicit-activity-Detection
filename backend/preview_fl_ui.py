"""Lightweight preview server for the unified SAFARI UI when local gitignored simulation pickles
are not present on disk. Serves /ui/ plus all /api/v1/recovery/* endpoints.

On machines that have the local dataset pickles, run the full app via:
    uvicorn backend.app:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend.fl_governance_router import fl_governance_router

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

app = FastAPI(
    title="SAFARI Unified UI Preview",
    description="Lightweight preview server for SAFARI Monitoring + FL, Three-Bank Verification & Governance",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(fl_governance_router)
app.mount("/ui", StaticFiles(directory=FRONTEND_DIR, html=True), name="safari-ui")


@app.get("/")
def home():
    return {"system": "SAFARI", "status": "preview_running", "ui": "/ui/"}


@app.get("/stream/metrics")
def preview_stream_metrics():
    return {
        "events_per_minute": 0,
        "detector_success": 0,
        "detector_failed": 0,
        "detector_insufficient_features": 0,
        "dead_letter_count": 0,
    }
