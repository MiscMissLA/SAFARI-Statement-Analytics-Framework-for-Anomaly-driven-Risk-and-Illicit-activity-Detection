import math
import gc
import sqlite3
import tempfile
import unittest
from pathlib import Path

from backend import app_predictor, ato_predictor, mule_predictor, npa_predictor
from backend import explainability
from backend.explainability import explain_app, explain_ato, explain_detection, explain_mule, explain_npa, initialize_explainers
from backend.kafka_stream import generate_replay_event, save_processing
from backend.event_schema import validate_event
from backend.orchestrator import process_event
from backend.unified_stream_data import next_stream_record


class AppExplainabilityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        initialize_explainers()

    def test_app_tree_explanation_adds_to_prediction_probability(self):
        X = app_predictor.prepare_app_input(next_stream_record("APP", randomize=False)["model_features"])
        prediction = app_predictor.score_app_input(X)
        result = explain_app(X, prediction["probability"])

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["model_output_space"], "raw_margin_log_odds")
        self.assertEqual(len(result["features"]), 39)
        self.assertLessEqual(result["additivity_error"], 1e-4)
        self.assertGreaterEqual(len(result["top_increasing"]) + len(result["top_decreasing"]), 1)
        self.assertTrue(math.isfinite(result["base_value"]))

    def test_app_event_carries_a_successful_explanation(self):
        result = process_event(validate_event(generate_replay_event("APP")))
        app_result = next(item for item in result["detections"] if item["detector"] == "APP")
        self.assertEqual(app_result["status"], "success")
        self.assertEqual(app_result["explainability"]["status"], "success")
        self.assertGreaterEqual(app_result["explainability"]["latency_ms"], 0)

    def test_unknown_detector_reports_an_explicit_unsupported_status(self):
        unknown = explain_detection("UNKNOWN", None, 0.5)
        self.assertEqual(unknown["status"], "unsupported_schema")

    def test_ato_tree_explanation_adds_to_prediction_probability(self):
        X = ato_predictor.prepare_ato_input(next_stream_record("ATO", randomize=False)["model_features"])
        prediction = ato_predictor.score_ato_input(X)
        result = explain_ato(X, prediction["probability"])

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["model_output_space"], "raw_margin_log_odds")
        self.assertEqual(len(result["features"]), 34)
        self.assertLessEqual(result["additivity_error"], 1e-4)
        self.assertGreaterEqual(len(result["top_increasing"]) + len(result["top_decreasing"]), 1)
        self.assertTrue(math.isfinite(result["base_value"]))

    def test_ato_event_carries_a_successful_explanation(self):
        result = process_event(validate_event(generate_replay_event("ATO")))
        ato_result = next(item for item in result["detections"] if item["detector"] == "ATO")
        self.assertEqual(ato_result["status"], "success")
        self.assertEqual(ato_result["explainability"]["status"], "success")

    def test_npa_tree_explanation_adds_to_prediction_probability(self):
        X = npa_predictor.prepare_npa_input(next_stream_record("NPA", randomize=False)["model_features"])
        prediction = npa_predictor.score_npa_input(X)
        result = explain_npa(X, prediction["probability"])

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["model_output_space"], "raw_margin_log_odds")
        self.assertEqual(len(result["features"]), 35)
        self.assertLessEqual(result["additivity_error"], 1e-4)
        self.assertGreaterEqual(len(result["top_increasing"]) + len(result["top_decreasing"]), 1)

    def test_npa_event_carries_a_successful_explanation(self):
        result = process_event(validate_event(generate_replay_event("NPA")))
        npa_result = next(item for item in result["detections"] if item["detector"] == "NPA")
        self.assertEqual(npa_result["status"], "success")
        self.assertEqual(npa_result["explainability"]["status"], "success")

    def test_mule_tree_explanation_adds_to_prediction_probability(self):
        X = mule_predictor.prepare_mule_input(next_stream_record("MULE", randomize=False)["model_features"])
        prediction = mule_predictor.score_mule_input(X)
        result = explain_mule(X, prediction["probability"])

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["model_output_space"], "probability")
        self.assertEqual(len(result["features"]), 29)
        self.assertLessEqual(result["additivity_error"], 1e-4)
        self.assertGreaterEqual(len(result["top_increasing"]) + len(result["top_decreasing"]), 1)
        self.assertTrue(math.isfinite(result["base_value"]))

    def test_mule_event_carries_a_successful_explanation(self):
        result = process_event(validate_event(generate_replay_event("MULE")))
        mule_result = next(item for item in result["detections"] if item["detector"] == "MULE")
        self.assertEqual(mule_result["status"], "success")
        self.assertEqual(mule_result["explainability"]["status"], "success")

    def test_explanation_failure_keeps_the_app_prediction(self):
        class BrokenExplainer:
            def __call__(self, *_args, **_kwargs):
                raise RuntimeError("simulated SHAP failure")

        previous = explainability._app_explainer
        try:
            explainability._app_explainer = BrokenExplainer()
            result = process_event(validate_event(generate_replay_event("APP")))
            app_result = next(item for item in result["detections"] if item["detector"] == "APP")
            self.assertEqual(app_result["status"], "success")
            self.assertEqual(app_result["explainability"]["status"], "failed")
        finally:
            explainability._app_explainer = previous

    def test_sqlite_persists_app_explanation_fields(self):
        from backend import kafka_stream

        original_path = kafka_stream.DB_PATH
        with tempfile.TemporaryDirectory() as directory:
            try:
                kafka_stream.DB_PATH = Path(directory) / "explanation.sqlite"
                result = process_event(validate_event(generate_replay_event("APP")))
                result["event_status"] = "success"
                self.assertTrue(save_processing(result))
                connection = sqlite3.connect(kafka_stream.DB_PATH)
                row = connection.execute(
                    "SELECT explanation_status, explanation_latency_ms, shap_base_value, "
                    "shap_values_json FROM detector_results WHERE detector = 'APP'"
                ).fetchone()
                connection.close()
                self.assertEqual(row[0], "success")
                self.assertGreaterEqual(row[1], 0)
                self.assertIsNotNone(row[2])
                self.assertIn('"contribution"', row[3])
            finally:
                kafka_stream.DB_PATH = original_path
                gc.collect()

    def test_sqlite_persists_npa_explanation_fields(self):
        from backend import kafka_stream

        original_path = kafka_stream.DB_PATH
        with tempfile.TemporaryDirectory() as directory:
            try:
                kafka_stream.DB_PATH = Path(directory) / "npa-explanation.sqlite"
                result = process_event(validate_event(generate_replay_event("NPA")))
                result["event_status"] = "success"
                self.assertTrue(save_processing(result))
                connection = sqlite3.connect(kafka_stream.DB_PATH)
                row = connection.execute(
                    "SELECT explanation_status, shap_base_value, shap_output_probability, shap_values_json "
                    "FROM detector_results WHERE detector = 'NPA'"
                ).fetchone()
                connection.close()
                self.assertEqual(row[0], "success")
                self.assertIsNotNone(row[1])
                self.assertIsNotNone(row[2])
                self.assertIn('"ORGANIZATION_TYPE"', row[3])
            finally:
                kafka_stream.DB_PATH = original_path
                gc.collect()


if __name__ == "__main__":
    unittest.main()
