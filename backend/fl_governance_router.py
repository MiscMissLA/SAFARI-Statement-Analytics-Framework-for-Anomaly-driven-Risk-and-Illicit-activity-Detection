"""Read-only FastAPI router serving SAFARI's verified APP & NPA Federated Learning,
Three-Bank Delayed Verification, and Evaluation & Governance evidence snapshots.

Design guarantees:
  - Strictly read-only: never executes training, mutates registries, or auto-promotes models.
  - Preserves public label isolation: /verification/public never exposes verified labels or
    ground-truth outcomes; those require the server-authorized audit endpoint.
  - Zero dependency on external cloud services or extra Python ML packages beyond FastAPI.
"""

from __future__ import annotations

import json
import math
import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Query, status

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EVIDENCE_DIR = PROJECT_ROOT / "data" / "fl_governance_evidence"
VALID_BANKS = ("client_1", "client_2", "client_3")

fl_governance_router = APIRouter(
    prefix="/api/v1/recovery",
    tags=["SAFARI Federated Learning, Three-Bank Verification & Governance"],
)


@lru_cache(maxsize=8)
def _load_evidence(filename: str) -> Dict[str, Any]:
    path = EVIDENCE_DIR / filename
    if not path.is_file():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Evidence snapshot '{filename}' not found in data/fl_governance_evidence/.",
        )
    return json.loads(path.read_text(encoding="utf-8"))


@fl_governance_router.get("/overview")
def get_recovery_overview() -> Dict[str, Any]:
    return _load_evidence("overview.json")


@fl_governance_router.get("/fl/showcase")
def get_recovery_fl_showcase() -> Dict[str, Any]:
    return _load_evidence("fl_showcase.json")


@fl_governance_router.get("/governance")
def get_recovery_governance() -> Dict[str, Any]:
    return _load_evidence("governance.json")


@fl_governance_router.get("/verification/public")
def get_recovery_verification_public(
    bank_id: str = Query(default="ALL"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
) -> Dict[str, Any]:
    raw = _load_evidence("verification_public.json")
    bank_norm = bank_id.strip()
    if bank_norm.upper() != "ALL" and bank_norm not in VALID_BANKS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Unknown bank_id '{bank_id}'.")

    all_app = raw.get("app_events") or []
    all_npa = raw.get("npa_fixtures_preview") or []
    if bank_norm.upper() != "ALL":
        filtered_app = [r for r in all_app if r.get("simulated_bank_id") == bank_norm]
        filtered_npa = [r for r in all_npa if r.get("simulated_bank_id") == bank_norm]
    else:
        filtered_app = list(all_app)
        filtered_npa = list(all_npa)

    total_app = len(filtered_app)
    total_pages = max(1, math.ceil(total_app / page_size)) if total_app else 1
    start = (page - 1) * page_size

    return {
        **raw,
        "app_events_total": total_app,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "app_events": filtered_app[start : start + page_size],
        "npa_fixtures_count": len(filtered_npa),
        "npa_fixtures_preview": filtered_npa[:15],
    }


@fl_governance_router.post("/verification/authorize-historical-audit")
def authorize_historical_verification_audit(
    bank_id: str = Query(default="ALL"),
) -> Dict[str, Any]:
    if os.environ.get("SAFARI_ALLOW_LOCAL_HISTORICAL_AUDIT", "1") != "1":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Server policy disabled local historical verification audit release.",
        )
    bank_norm = bank_id.strip()
    key = "ALL" if bank_norm.upper() == "ALL" else bank_norm
    if key != "ALL" and key not in VALID_BANKS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Unknown bank_id '{bank_id}'.")
    priv = _load_evidence("verification_privileged.json")
    payload = priv.get(key)
    if payload is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Audit payload missing for '{key}'.")
    return payload
