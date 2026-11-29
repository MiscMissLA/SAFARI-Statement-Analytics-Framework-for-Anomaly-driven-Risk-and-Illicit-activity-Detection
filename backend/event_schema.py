"""Validation for versioned SAFARI business events."""

from datetime import datetime
from uuid import UUID

EVENT_TYPES = {
    "payment.initiated",
    "payment.completed",
    "loan.application_submitted",
    "loan.repayment_posted",
    "account.mule_snapshot",
    "session.ato_activity",
}
SCHEMA_VERSION = "1.0"
REQUIRED_FIELDS = {
    "event_id", "event_type", "event_time", "entity_id", "source",
    "schema_version", "payload", "simulated_data",
}


class EventValidationError(ValueError):
    """Raised when an event does not conform to the SAFARI event contract."""


def validate_event(value):
    if not isinstance(value, dict):
        raise EventValidationError("Event must be a JSON object")
    missing = sorted(REQUIRED_FIELDS - value.keys())
    if missing:
        raise EventValidationError(f"Missing required event fields: {missing}")
    if not isinstance(value["event_id"], str):
        raise EventValidationError("event_id must be a UUID string")
    try:
        UUID(value["event_id"])
    except (ValueError, AttributeError) as exc:
        raise EventValidationError("event_id must be a UUID string") from exc
    kind = value["event_type"]
    if not isinstance(kind, str) or kind not in EVENT_TYPES:
        raise EventValidationError(f"Unsupported event_type: {kind!r}")
    if value["schema_version"] != SCHEMA_VERSION:
        raise EventValidationError(f"Unsupported schema_version: {value['schema_version']!r}")
    if not isinstance(value["event_time"], str):
        raise EventValidationError("event_time must be an ISO-8601 timestamp")
    try:
        event_time = datetime.fromisoformat(value["event_time"].replace("Z", "+00:00"))
    except ValueError as exc:
        raise EventValidationError("event_time must be an ISO-8601 timestamp") from exc
    if event_time.tzinfo is None:
        raise EventValidationError("event_time must include a timezone")
    if value["entity_id"] is not None and not isinstance(value["entity_id"], str):
        raise EventValidationError("entity_id must be a string or null")
    if not isinstance(value["source"], str) or not value["source"].strip():
        raise EventValidationError("source must be a non-empty string")
    if not isinstance(value["payload"], dict):
        raise EventValidationError("payload must be a JSON object")
    if not isinstance(value["simulated_data"], bool):
        raise EventValidationError("simulated_data must be true or false")
    return value
