"""End-to-end verification tests for Phase 1–4:
  - Unified preprocessed APP (39f) + NPA (35f) label-free streaming dataset
  - Exact feature-signature matching router (only matching trained FL model is invoked)
  - Trained FL LightGBM inference + local SHAP TreeExplainer for both APP & NPA
  - Session-aware SQLite persistence, fixed events_per_minute metric, and Overview analytics APIs
"""

from __future__ import annotations

import json
import tempfile
import unittest
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from backend import app_predictor, ato_predictor, kafka_stream, mule_predictor, npa_predictor
from backend.app import app
from backend.event_schema import EventValidationError, validate_event
from backend.orchestrator import match_event_to_models, process_event
from backend.unified_stream_data import load_unified_manifest, load_unified_records

PROHIBITED_LABELS = {"isFraud", "is_fraud", "app_fraud_label", "TARGET", "target", "ground_truth", "dataset_split", "account_key"}


class TestUnifiedFLStreamAndFeatureMatching(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_01_unified_dataset_schema_and_zero_labels(self) -> None:
        manifest = load_unified_manifest()
        records = load_unified_records()
        self.assertEqual(len(records), 4000)
        self.assertEqual(manifest["app_records"], 1000)
        self.assertEqual(manifest["npa_records"], 1000)
        self.assertEqual(manifest["mule_records"], 1000)
        self.assertEqual(manifest["ato_records"], 1000)
        self.assertTrue(manifest["labels_stripped"])
        self.assertFalse(manifest["protected_phase_b_test_accessed"])
        self.assertEqual(manifest["mule_split_restriction"], "2018_temporal_holdout_only")
        self.assertEqual(manifest["ato_split_restriction"], "chronological_X_test_final_15pct_only")

        for rec in records[:80]:
            keys = set(rec["model_features"].keys())
            self.assertEqual(keys & PROHIBITED_LABELS, set())
            if rec["domain"] == "APP":
                self.assertEqual(keys, app_predictor.APP_FEATURE_SET)
            elif rec["domain"] == "NPA":
                self.assertEqual(keys, npa_predictor.NPA_FEATURE_SET)
            elif rec["domain"] == "MULE":
                self.assertEqual(keys, mule_predictor.MULE_FEATURE_SET)
            else:
                self.assertEqual(rec["domain"], "ATO")
                self.assertEqual(keys, ato_predictor.ATO_FEATURE_SET)

    def test_02_feature_signature_matching_routes_only_to_matching_trained_model(self) -> None:
        app_ev = kafka_stream.generate_replay_event("APP")
        npa_ev = kafka_stream.generate_replay_event("NPA")
        mule_ev = kafka_stream.generate_replay_event("MULE")
        ato_ev = kafka_stream.generate_replay_event("ATO")

        # 1. Standard APP entry -> ONLY APP_FL_HYBRID_R5_v1 invoked
        app_res = process_event(validate_event(app_ev))
        self.assertEqual(app_res["invoked_detectors"], ["APP"])
        self.assertEqual(app_res["feature_routing"]["matched_models"], ["APP"])
        app_det = next(d for d in app_res["detections"] if d["detector"] == "APP")
        npa_det = next(d for d in app_res["detections"] if d["detector"] == "NPA")
        mule_det = next(d for d in app_res["detections"] if d["detector"] == "MULE")
        ato_det = next(d for d in app_res["detections"] if d["detector"] == "ATO")
        self.assertEqual(app_det["status"], "success")
        self.assertEqual(app_det["model_version"], "APP_FL_HYBRID_R5_v1")
        self.assertEqual(app_det["feature_match"]["matched_count"], 39)
        self.assertEqual(app_det["explainability"]["status"], "success")
        self.assertEqual(npa_det["status"], "skipped")
        self.assertFalse(npa_det["invoked"])
        self.assertEqual(npa_det["feature_match"]["matched_count"], 0)
        self.assertEqual(mule_det["status"], "skipped")
        self.assertFalse(mule_det["invoked"])
        self.assertEqual(mule_det["feature_match"]["matched_count"], 0)
        self.assertEqual(ato_det["status"], "skipped")
        self.assertFalse(ato_det["invoked"])

        # 2. Swapped event_type on APP -> STILL routes ONLY to APP
        swapped_app = {**app_ev, "event_type": "loan.application_submitted"}
        swapped_res = process_event(validate_event(swapped_app))
        self.assertEqual(swapped_res["invoked_detectors"], ["APP"])

        # 3. Swapped event_type on NPA -> STILL routes ONLY to NPA
        swapped_npa = {**npa_ev, "event_type": "payment.initiated"}
        swapped_npa_res = process_event(validate_event(swapped_npa))
        self.assertEqual(swapped_npa_res["invoked_detectors"], ["NPA"])
        npa_scored = next(d for d in swapped_npa_res["detections"] if d["detector"] == "NPA")
        self.assertEqual(npa_scored["model_version"], "NPA_REF_LGBM_50_R5")
        self.assertEqual(npa_scored["feature_match"]["matched_count"], 35)
        self.assertEqual(npa_scored["explainability"]["status"], "success")

        # 4. Swapped event_type on MULE -> STILL routes ONLY to MULE
        swapped_mule = {**mule_ev, "event_type": "payment.initiated"}
        mule_res = process_event(validate_event(swapped_mule))
        self.assertEqual(mule_res["invoked_detectors"], ["MULE"])
        mule_scored = next(d for d in mule_res["detections"] if d["detector"] == "MULE")
        self.assertEqual(mule_scored["model_version"], "SAFARI_MULE_RF_v1")
        self.assertEqual(mule_scored["feature_match"]["matched_count"], 29)
        self.assertEqual(mule_scored["explainability"]["status"], "success")
        self.assertEqual(mule_scored["explainability"]["model_output_space"], "probability")

        # 5. Swapped event_type on ATO -> STILL routes ONLY to ATO (never cross-routes to APP!)
        swapped_ato = {**ato_ev, "event_type": "payment.initiated"}
        ato_res = process_event(validate_event(swapped_ato))
        self.assertEqual(ato_res["invoked_detectors"], ["ATO"])
        ato_scored = next(d for d in ato_res["detections"] if d["detector"] == "ATO")
        self.assertEqual(ato_scored["model_version"], "SAFARI_ATO_XGB_v2")
        self.assertEqual(ato_scored["feature_match"]["matched_count"], 34)
        self.assertEqual(ato_scored["explainability"]["status"], "success")
        self.assertEqual(ato_scored["explainability"]["model_output_space"], "raw_margin_log_odds")

        # 5. Incomplete/corrupt features -> NO model invoked
        partial_ev = {
            "event_id": str(uuid.uuid4()),
            "event_type": "payment.initiated",
            "event_time": "2026-11-27T17:00:00+00:00",
            "entity_id": "BAD-001",
            "source": "unittest",
            "schema_version": "1.0",
            "payload": {"model_features": {"amount": 500.0, "type": "TRANSFER"}},
            "simulated_data": True,
        }
        partial_res = process_event(validate_event(partial_ev))
        self.assertEqual(partial_res["invoked_detectors"], [])
        self.assertEqual(match_event_to_models(partial_ev)["matched_models"], [])

    def test_03_session_tracking_analytics_and_fixed_events_per_minute(self) -> None:
        old_db = kafka_stream.DB_PATH
        with tempfile.TemporaryDirectory() as tmp:
            try:
                kafka_stream.DB_PATH = Path(tmp) / "test_stream.db"
                kafka_stream.initialize_db(force=True)

                s1 = kafka_stream.run_local_fl_stream_session(count=12, detector="ALL", label="Session #1 Test")
                s2 = kafka_stream.run_local_fl_stream_session(count=10, detector="APP", label="Session #2 APP")

                self.assertEqual(s1["processed_events"], 12)
                self.assertEqual(s2["processed_events"], 10)

                sessions = kafka_stream.list_stream_sessions()
                self.assertEqual(len(sessions), 2)
                self.assertEqual(sessions[0]["session_id"], s2["session_id"])

                analytics_s1 = kafka_stream.get_session_analytics(session_id=s1["session_id"], domain="ALL")
                self.assertEqual(analytics_s1["kpis"]["monitored_events"], 12)
                self.assertEqual(sum(r["count"] for r in analytics_s1["risk_distribution"]), 12)
                self.assertGreaterEqual(len(analytics_s1["timeline"]), 3)

                metrics = kafka_stream.stream_metrics()
                self.assertEqual(metrics["events_processed"], 22)
                self.assertEqual(metrics["events_per_minute"], 22)
                self.assertEqual(metrics["sessions_count"], 2)
            finally:
                kafka_stream.DB_PATH = old_db
                kafka_stream.initialize_db(force=True)

    def test_04_fastapi_endpoints_return_fl_models_simulate_and_analytics(self) -> None:
        m_resp = self.client.get("/api/v1/stream/models")
        self.assertEqual(m_resp.status_code, 200)
        m_body = m_resp.json()
        self.assertEqual(m_body["routing_mode"], "EXACT_FEATURE_SIGNATURE_MATCHING")
        self.assertEqual(m_body["models"]["APP"]["model_version"], "APP_FL_HYBRID_R5_v1")
        self.assertEqual(m_body["models"]["NPA"]["model_version"], "NPA_REF_LGBM_50_R5")
        self.assertEqual(m_body["models"]["MULE"]["model_version"], "SAFARI_MULE_RF_v1")
        self.assertEqual(m_body["models"]["ATO"]["model_version"], "SAFARI_ATO_XGB_v2")
        self.assertEqual(m_body["unified_dataset"]["mule_records"], 1000)
        self.assertEqual(m_body["unified_dataset"]["ato_records"], 1000)

        sim_app = self.client.get("/simulate/app")
        self.assertEqual(sim_app.status_code, 200)
        self.assertEqual(sim_app.json()["invoked_detectors"], ["APP"])

        sim_npa = self.client.get("/simulate/npa")
        self.assertEqual(sim_npa.status_code, 200)
        self.assertEqual(sim_npa.json()["invoked_detectors"], ["NPA"])

        sim_mule = self.client.get("/simulate/mule")
        self.assertEqual(sim_mule.status_code, 200)
        self.assertEqual(sim_mule.json()["invoked_detectors"], ["MULE"])

        sim_ato = self.client.get("/simulate/ato")
        self.assertEqual(sim_ato.status_code, 200)
        self.assertEqual(sim_ato.json()["invoked_detectors"], ["ATO"])

        an_resp = self.client.get("/api/v1/stream/sessions/all/analytics")
        self.assertEqual(an_resp.status_code, 200)
        self.assertIn("kpis", an_resp.json())
        self.assertIn("risk_distribution", an_resp.json())
        self.assertEqual(len(an_resp.json()["model_breakdown"]), 4)

    def test_05_crlf_converted_model_files_load_bit_exact(self) -> None:
        """Verify Windows Git autocrlf (CRLF) cannot break LightGBM tree_sizes offsets for APP or NPA."""
        from backend.unified_stream_data import next_stream_record

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)

            app_crlf = tmp_dir / "app_crlf_model.txt"
            app_raw = app_predictor.APP_FL_MODEL_PATH.read_bytes().decode("utf-8").replace("\r\n", "\n")
            app_crlf.write_bytes(app_raw.replace("\n", "\r\n").encode("utf-8"))
            app_loaded = app_predictor._load_lgb_booster_lf_safe(app_crlf)
            self.assertEqual(app_loaded.num_trees(), app_predictor.APP_NUM_TREES)

            npa_crlf = tmp_dir / "npa_crlf_model.txt"
            npa_raw = npa_predictor.NPA_FL_MODEL_PATH.read_bytes().decode("utf-8").replace("\r\n", "\n")
            npa_crlf.write_bytes(npa_raw.replace("\n", "\r\n").encode("utf-8"))
            npa_loaded = npa_predictor._load_lgb_booster_lf_safe(npa_crlf)
            self.assertEqual(npa_loaded.num_trees(), npa_predictor.NPA_NUM_TREES)

            app_rec = next_stream_record("APP")
            app_frame = app_predictor.prepare_app_input(app_rec["model_features"])
            self.assertEqual(float(app_loaded.predict(app_frame)[0]), float(app_predictor.model.predict(app_frame)[0]))

            npa_rec = next_stream_record("NPA")
            npa_frame = npa_predictor.prepare_npa_input(npa_rec["model_features"])
            self.assertEqual(float(npa_loaded.predict(npa_frame)[0]), float(npa_predictor.model.predict(npa_frame)[0]))


if __name__ == "__main__":
    unittest.main()
