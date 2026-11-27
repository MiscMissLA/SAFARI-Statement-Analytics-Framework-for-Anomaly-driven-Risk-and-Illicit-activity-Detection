"""Verification tests for the integrated SAFARI FL, Three-Bank Verification, and Governance APIs & UI assets."""

from __future__ import annotations

import unittest
from pathlib import Path
from typing import Any, Set

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

from backend.fl_governance_router import fl_governance_router

ROOT_DIR = Path(__file__).resolve().parent.parent


def _build_test_app() -> FastAPI:
    test_app = FastAPI()
    test_app.include_router(fl_governance_router)
    test_app.mount("/ui", StaticFiles(directory=ROOT_DIR / "frontend", html=True), name="safari-ui")
    return test_app

PROHIBITED_LABEL_KEYS = frozenset(
    {
        "app_fraud_label",
        "isFraud",
        "TARGET",
        "target",
        "ground_truth",
        "ground_truth_label",
        "verified_label",
        "positives",
        "negatives",
        "verification_outcome",
        "classification_outcome",
    }
)


def _collect_keys(obj: Any, out: Set[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            out.add(str(k))
            _collect_keys(v, out)
    elif isinstance(obj, list):
        for item in obj:
            _collect_keys(item, out)


class TestSafariUnifiedFLGovernance(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(_build_test_app())

    def test_00_backend_app_registers_fl_governance_router(self) -> None:
        app_src = (ROOT_DIR / "backend" / "app.py").read_text(encoding="utf-8")
        self.assertIn("from backend.fl_governance_router import fl_governance_router", app_src)
        self.assertIn("app.include_router(fl_governance_router)", app_src)

    def test_01_ui_static_assets_mounted(self) -> None:
        for path in ("/ui/", "/ui/fl_charts.js", "/ui/fl_pages.js", "/ui/style.css", "/ui/script.js"):
            resp = self.client.get(path)
            self.assertEqual(resp.status_code, 200, f"Failed to fetch {path}")
        html = self.client.get("/ui/").text
        self.assertIn("Three-Bank Verification", html)
        self.assertIn("Federated Learning", html)
        self.assertIn("Evaluation &amp; Governance", html)

    def test_02_verification_public_label_isolation_and_filtering(self) -> None:
        resp = self.client.get("/api/v1/recovery/verification/public?bank_id=ALL&page=1&page_size=20")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertFalse(body["labels_exposed"])
        self.assertTrue(body["npa_authorized"])
        self.assertEqual(body["npa_authorization_status"], "AUTHORIZED")
        self.assertEqual(len(body["app_events"]), 20)
        self.assertEqual(body["app_events_total"], 181)

        keys: Set[str] = set()
        _collect_keys(body, keys)
        self.assertEqual(keys & PROHIBITED_LABEL_KEYS, set())

        c1 = self.client.get("/api/v1/recovery/verification/public?bank_id=client_1&page=1&page_size=20")
        self.assertEqual(c1.status_code, 200)
        self.assertTrue(all(e["simulated_bank_id"] == "client_1" for e in c1.json()["app_events"]))

    def test_03_privileged_verification_audit_returns_app_and_npa_outcomes(self) -> None:
        resp = self.client.post("/api/v1/recovery/verification/authorize-historical-audit?bank_id=ALL")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["overall_strict_confusion"], {"TP": 34, "TN": 143, "FP": 0, "FN": 3})
        self.assertEqual(body["strict_false_negatives_count"], 3)
        self.assertTrue(body["npa_verified_audit"]["available"])
        self.assertEqual(body["npa_verified_audit"]["models"]["NPA_REF_LGBM_50"]["total_verified_applicants"], 155810)

    def test_04_fl_showcase_and_governance_parity_and_cleanliness(self) -> None:
        fl_resp = self.client.get("/api/v1/recovery/fl/showcase")
        gov_resp = self.client.get("/api/v1/recovery/governance")
        ov_resp = self.client.get("/api/v1/recovery/overview")
        for r in (fl_resp, gov_resp, ov_resp):
            self.assertEqual(r.status_code, 200)
            self.assertNotIn("APP_FL_R5_v1", r.text)
            self.assertNotIn("fl_r5", r.text)

        fl = fl_resp.json()
        self.assertEqual(fl["algorithm"], "FedGBDT-Hybrid")
        self.assertEqual(fl["hybrid_evaluation_summary"]["trees_before"], 4)
        self.assertEqual(fl["hybrid_evaluation_summary"]["trees_after"], 10)
        self.assertEqual(fl["npa_fl_readiness"]["data_authorization"]["status"], "AUTHORIZED")
        self.assertIn("NPA_REF_LGBM_50", fl["npa_fl_rounds"]["models"])
        self.assertIn("NPA_REF_LGBM_100", fl["npa_fl_rounds"]["models"])
        self.assertEqual(
            set(fl["npa_fl_rounds"]["models"]["NPA_REF_LGBM_50"]["per_bank_validation"].keys()),
            {"client_1", "client_2", "client_3"},
        )

        gov = gov_resp.json()
        self.assertFalse(gov["auto_promotion_enabled"])
        self.assertFalse(gov["bypass_promote_button_allowed"])
        self.assertEqual(gov["deployed_inference_version"], "APP_FL_HYBRID_R5_v1")
        self.assertEqual(gov["deployed_npa_inference_version"], "NPA_REF_LGBM_50_R5")
        self.assertEqual(gov["hybrid_governed_decision"], "DEPLOYED")
        self.assertTrue(gov["npa_governance"]["authorized"])
        self.assertEqual(gov["npa_governance"]["npa_governed_decision"], "DEPLOYED")
        self.assertEqual(gov["npa_governance"]["deployed_inference_version"], "NPA_REF_LGBM_50_R5")
        self.assertEqual(len(gov["four_stage_separation"]), 4)
        self.assertEqual(len(gov["npa_governance"]["npa_four_stage_separation"]), 4)
        self.assertTrue(gov["npa_governance"]["npa_evaluation_summary"]["available"])
        self.assertEqual(fl["deployed_inference_version"], "APP_FL_HYBRID_R5_v1")
        self.assertEqual(fl["deployed_npa_inference_version"], "NPA_REF_LGBM_50_R5")
        self.assertTrue(fl["original_app_lineage"]["hybrid_experiment_candidate"]["is_deployed"])


if __name__ == "__main__":
    unittest.main()
