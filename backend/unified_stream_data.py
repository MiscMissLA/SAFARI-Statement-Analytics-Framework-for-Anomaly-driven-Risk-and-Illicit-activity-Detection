"""Loader for the unified label-free preprocessed APP (39f) + NPA (35f) + MULE (29f) + ATO (34f) streaming dataset."""

from __future__ import annotations

import json
import random
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List

BASE_DIR = Path(__file__).resolve().parent.parent
UNIFIED_DATASET_PATH = BASE_DIR / "data" / "streaming" / "unified_app_npa_stream_dataset.jsonl"
UNIFIED_MANIFEST_PATH = BASE_DIR / "data" / "streaming" / "unified_stream_manifest.json"

_cursor_lock = threading.Lock()
_cursor_by_domain = {"ALL": 0, "APP": 0, "NPA": 0, "MULE": 0, "ATO": 0}


@lru_cache(maxsize=1)
def load_unified_records() -> List[Dict[str, Any]]:
    if not UNIFIED_DATASET_PATH.is_file():
        raise FileNotFoundError(f"Unified streaming dataset not found at {UNIFIED_DATASET_PATH}")
    records: List[Dict[str, Any]] = []
    with UNIFIED_DATASET_PATH.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


@lru_cache(maxsize=1)
def load_unified_manifest() -> Dict[str, Any]:
    if not UNIFIED_MANIFEST_PATH.is_file():
        return {}
    return json.loads(UNIFIED_MANIFEST_PATH.read_text(encoding="utf-8"))


def get_records_for_domain(domain: str = "ALL") -> List[Dict[str, Any]]:
    dom = (domain or "ALL").upper()
    all_recs = load_unified_records()
    if dom == "ALL":
        return all_recs
    return [r for r in all_recs if r.get("domain") == dom]


def next_stream_record(domain: str = "ALL", randomize: bool = True) -> Dict[str, Any]:
    """Return a record from the unified APP+NPA preprocessed streaming dataset."""
    dom = (domain or "ALL").upper()
    pool = get_records_for_domain(dom)
    if not pool:
        raise ValueError(f"No unified stream records available for domain={dom!r}")
    if randomize:
        return random.choice(pool)
    with _cursor_lock:
        idx = _cursor_by_domain.get(dom, 0) % len(pool)
        _cursor_by_domain[dom] = idx + 1
        return pool[idx]
