"""One-off event simulation router using the unified preprocessed APP + NPA + MULE + ATO dataset and Feature-Match Orchestrator."""

from __future__ import annotations

import itertools
import uuid
from datetime import datetime, timezone
from typing import Any, Dict

from backend.event_schema import validate_event
from backend.orchestrator import process_event
from backend.unified_stream_data import next_stream_record

_cycle = itertools.cycle(["APP", "NPA", "MULE", "ATO"])


def simulate_event(detector: str | None = None) -> Dict[str, Any]:
    target = (detector or next(_cycle)).upper()
    if target not in ("APP", "NPA", "MULE", "ATO"):
        target = "APP"
    rec = next_stream_record(target, randomize=True)
    event = validate_event(
        {
            "event_id": str(uuid.uuid4()),
            "event_type": rec["event_type"],
            "event_time": datetime.now(timezone.utc).isoformat(),
            "entity_id": rec["entity_id"],
            "source": rec["source"],
            "schema_version": "1.0",
            "payload": {
                "record_id": rec["record_id"],
                "bank_id": rec["bank_id"],
                "feature_schema_id": rec["feature_schema_id"],
                "model_features": rec["model_features"],
            },
            "simulated_data": True,
        }
    )
    return process_event(event)
