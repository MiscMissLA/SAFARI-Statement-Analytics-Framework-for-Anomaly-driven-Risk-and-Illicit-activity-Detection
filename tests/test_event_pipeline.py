import json
import tempfile
import unittest
import uuid
from pathlib import Path

from backend.event_schema import EventValidationError, validate_event
from backend.kafka_stream import _json_default, generate_replay_event, recent_results, save_processing
from backend.orchestrator import detectors_for_event, process_event


def make_event(event_type, payload=None):
    return {
        "event_id": str(uuid.uuid4()),
        "event_type": event_type,
        "event_time": "2026-10-25T12:00:00+05:30",
        "entity_id": "SIM-ENTITY-1",
        "source": "unittest",
        "schema_version": "1.0",
        "payload": payload or {},
        "simulated_data": True,
    }


class EventPipelineTests(unittest.TestCase):
    def test_schema_rejects_unknown_event_type(self):
        with self.assertRaisesRegex(EventValidationError, "Unsupported event_type"):
            validate_event(make_event("payment.reversed"))

    def test_business_event_routing_and_missing_features(self):
        cases = {
            "payment.initiated": "APP", "payment.completed": "APP",
            "loan.application_submitted": "NPA", "loan.repayment_posted": "NPA",
        }
        for event_type, detector in cases.items():
            with self.subTest(event_type=event_type):
                event = validate_event(make_event(event_type))
                self.assertEqual(detectors_for_event(event), [detector])
                outcome = process_event(event)
                result = next(item for item in outcome["detections"] if item["detector"] == detector)
                self.assertEqual(result["detector"], detector)
                self.assertEqual(result["status"], "insufficient_features")
                self.assertFalse(result["invoked"])
                self.assertIsNone(result["probability"])
                self.assertEqual(sum(item["status"] == "skipped" for item in outcome["detections"]), 2)

    def test_payment_can_route_to_ato_when_account_context_is_present(self):
        event = validate_event(make_event("payment.initiated", {"account_activity_context": {}}))
        self.assertEqual(detectors_for_event(event), ["APP", "ATO"])
        outcome = process_event(event)
        statuses = {r["detector"]: r["status"] for r in outcome["detections"]}
        self.assertEqual(statuses, {"APP": "insufficient_features", "ATO": "insufficient_features", "NPA": "skipped"})

    def test_payment_with_complete_evidence_can_score_app_and_ato(self):
        from backend import ato_predictor

        event = generate_replay_event("APP")
        event["payload"].pop("replay_detector")
        event["payload"]["account_activity_context"] = {
            "feature_schema_id": "ato_X_test_v1",
            "model_features": ato_predictor.X_test[0].tolist(),
        }
        outcome = process_event(validate_event(event))
        statuses = {item["detector"]: item["status"] for item in outcome["detections"]}
        self.assertEqual(statuses, {"APP": "success", "ATO": "success", "NPA": "skipped"})
        self.assertEqual(set(outcome["invoked_detectors"]), {"APP", "ATO"})

    def test_replay_records_score_with_saved_predictors_after_json_roundtrip(self):
        for detector in ("APP", "ATO", "NPA"):
            with self.subTest(detector=detector):
                event = generate_replay_event(detector)
                event = json.loads(json.dumps(event, default=_json_default))
                validate_event(event)
                outcome = process_event(event)
                result = next(item for item in outcome["detections"] if item["detector"] == detector)
                self.assertEqual(result["detector"], detector)
                self.assertEqual(result["status"], "success")
                self.assertGreaterEqual(result["probability"], 0)
                self.assertLessEqual(result["probability"], 1)
                self.assertIn(result["predicted_class"], (0, 1))
                self.assertIn(result["risk_level"], {"LOW", "MEDIUM", "HIGH", "CRITICAL"})

    def test_missing_npa_category_is_not_filled_for_inference(self):
        from backend import npa_predictor

        event = generate_replay_event("NPA")
        category = npa_predictor.NPA_CATEGORICAL_FEATURES[0]
        event["payload"]["model_features"][category] = None
        result = next(item for item in process_event(validate_event(event))["detections"]
                      if item["detector"] == "NPA")
        self.assertEqual(result["status"], "insufficient_features")
        self.assertIn(category, result["missing_features"])

    def test_event_persistence_is_idempotent(self):
        from backend import kafka_stream

        old_path = kafka_stream.DB_PATH
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                kafka_stream.DB_PATH = Path(temp_dir) / "pipeline.sqlite"
                event = generate_replay_event("ATO")
                result = process_event(validate_event(event))
                result["event_status"] = next(item["status"] for item in result["detections"] if item["detector"] == "ATO")
                self.assertTrue(save_processing(result))
                self.assertFalse(save_processing(result))
                stored = recent_results(10)
                self.assertEqual(len(stored), 1)
                self.assertEqual(stored[0]["event"]["event_id"], event["event_id"])
            finally:
                kafka_stream.DB_PATH = old_path

    def test_kafka_message_handler_persists_and_deduplicates_event(self):
        from backend import kafka_stream

        class CompletedSend:
            def get(self, timeout=None):
                return True

        class FakeProducer:
            def __init__(self):
                self.messages = []

            def send(self, topic, value):
                self.messages.append((topic, value))
                return CompletedSend()

        old_path = kafka_stream.DB_PATH
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                kafka_stream.DB_PATH = Path(temp_dir) / "pipeline.sqlite"
                producer = FakeProducer()
                event = make_event("payment.initiated", {"amount": 225.5})
                raw = json.dumps(event).encode("utf-8")
                self.assertEqual(kafka_stream._handle_message(raw, producer), "processed")
                self.assertEqual(kafka_stream._handle_message(raw, producer), "duplicate")
                self.assertEqual(len(recent_results(10)), 1)
                self.assertEqual([topic for topic, _ in producer.messages], [kafka_stream.RESULT_TOPIC])

                invalid = make_event("payment.unknown")
                outcome = kafka_stream._handle_message(json.dumps(invalid).encode("utf-8"), producer)
                self.assertEqual(outcome, "dead_letter")
                self.assertEqual(producer.messages[-1][0], kafka_stream.DEAD_LETTER_TOPIC)
            finally:
                kafka_stream.DB_PATH = old_path


if __name__ == "__main__":
    unittest.main()
