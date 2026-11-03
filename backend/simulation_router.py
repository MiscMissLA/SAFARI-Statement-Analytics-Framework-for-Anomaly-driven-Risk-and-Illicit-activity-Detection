from itertools import cycle

from backend.event_schema import validate_event
from backend.kafka_stream import generate_replay_event
from backend.orchestrator import process_event


_models = cycle([
    "NPA",
    "APP",
    "ATO",
])


def simulate_event():
    """Score one replay event through the same path as the live stream.

    This deliberately does not publish to Kafka or persist to SQLite: it is a
    manual preview. It does use validation, preprocessing, prediction, and
    SHAP, so the dashboard cannot show a misleading explanation-less result.
    """
    detector = next(_models)
    event = validate_event(generate_replay_event(detector))
    result = process_event(event)
    result["event_status"] = "success"
    result["simulation_mode"] = "one_off_pipeline_test"
    return result
