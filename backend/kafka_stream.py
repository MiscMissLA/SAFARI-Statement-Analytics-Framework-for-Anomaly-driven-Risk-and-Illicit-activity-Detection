"""Session-aware Kafka event transport, unified APP+NPA+MULE+ATO streaming, SQLite WAL persistence, and session analytics."""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from kafka import KafkaConsumer, KafkaProducer
except ImportError:  # Allow local FL batch sessions, analytics, and tests even if kafka-python is not installed.
    KafkaConsumer = None  # type: ignore[assignment]
    KafkaProducer = None  # type: ignore[assignment]

from backend import app_predictor, ato_predictor, mule_predictor, npa_predictor
from backend.event_schema import EventValidationError, validate_event
from backend.orchestrator import process_event
from backend.unified_stream_data import next_stream_record

BASE_DIR = Path(__file__).resolve().parent.parent
BROKER = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "127.0.0.1:9092")
TOPIC = os.getenv("KAFKA_TRANSACTION_TOPIC", "safari-business-events")
RESULT_TOPIC = os.getenv("KAFKA_RESULT_TOPIC", "safari-results")
DEAD_LETTER_TOPIC = os.getenv("KAFKA_DEAD_LETTER_TOPIC", "safari-dead-letter")
CONSUMER_GROUP = os.getenv("KAFKA_CONSUMER_GROUP", "safari-orchestrator-v1")
DB_PATH = Path(os.getenv("SAFARI_STREAM_DB", BASE_DIR / "data" / "safari_stream.db"))

_consumer_thread: Optional[threading.Thread] = None
_stop = threading.Event()
_producer_thread: Optional[threading.Thread] = None
_producer_stop = threading.Event()
_state_lock = threading.Lock()
_http_producer_lock = threading.Lock()
_http_producer: Optional[KafkaProducer] = None
_db_init_lock = threading.Lock()
_db_initialized_for: Optional[str] = None
_active_session_id: Optional[str] = None

_worker_state: Dict[str, Any] = {
    "producer": "stopped",
    "consumer": "stopped",
    "last_error": None,
    "active_session_id": None,
}
logger = logging.getLogger("safari.stream")
logger.setLevel(logging.INFO)


@contextmanager
def _database():
    connection = sqlite3.connect(DB_PATH, timeout=15.0)
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=NORMAL")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _set_state(worker: str, state: str, error: Any = None) -> None:
    with _state_lock:
        _worker_state[worker] = state
        if error is not None:
            _worker_state["last_error"] = str(error)
        elif state == "connected":
            _worker_state["last_error"] = None


def stream_status() -> Dict[str, Any]:
    with _state_lock:
        return {
            **_worker_state,
            "broker": BROKER,
            "active_session_id": _active_session_id,
            "producer_alive": bool(_producer_thread and _producer_thread.is_alive()),
            "consumer_alive": bool(_consumer_thread and _consumer_thread.is_alive()),
        }


def _log(action: str, **fields: Any) -> None:
    logger.info(
        json.dumps({"action": action, "timestamp": datetime.now(timezone.utc).isoformat(), **fields}, default=str)
    )


def initialize_db(force: bool = False) -> None:
    global _db_initialized_for
    db_key = str(Path(DB_PATH).resolve())
    if not force and _db_initialized_for == db_key and Path(DB_PATH).is_file():
        return
    with _db_init_lock:
        if not force and _db_initialized_for == db_key and Path(DB_PATH).is_file():
            return
        Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
        with _database() as conn:
            conn.execute(
                """CREATE TABLE IF NOT EXISTS stream_sessions (
                    session_id TEXT PRIMARY KEY,
                    label TEXT NOT NULL,
                    started_at TEXT NOT NULL,
                    ended_at TEXT,
                    status TEXT NOT NULL,
                    detector_filter TEXT NOT NULL DEFAULT 'ALL',
                    events_per_second REAL NOT NULL DEFAULT 1.0,
                    source_mode TEXT NOT NULL DEFAULT 'kafka_live',
                    app_model_version TEXT NOT NULL,
                    npa_model_version TEXT NOT NULL,
                    mule_model_version TEXT NOT NULL DEFAULT 'SAFARI_MULE_RF_v1',
                    ato_model_version TEXT NOT NULL DEFAULT 'SAFARI_ATO_XGB_v2'
                )"""
            )
            sess_cols = {row[1] for row in conn.execute("PRAGMA table_info(stream_sessions)")}
            if "mule_model_version" not in sess_cols:
                conn.execute(
                    "ALTER TABLE stream_sessions ADD COLUMN mule_model_version TEXT NOT NULL DEFAULT 'SAFARI_MULE_RF_v1'"
                )
            if "ato_model_version" not in sess_cols:
                conn.execute(
                    "ALTER TABLE stream_sessions ADD COLUMN ato_model_version TEXT NOT NULL DEFAULT 'SAFARI_ATO_XGB_v2'"
                )
            conn.execute(
                """CREATE TABLE IF NOT EXISTS events (
                    event_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL DEFAULT 'legacy_session',
                    event_type TEXT NOT NULL,
                    event_time TEXT NOT NULL,
                    entity_id TEXT,
                    source TEXT NOT NULL,
                    schema_version TEXT NOT NULL,
                    simulated_data INTEGER NOT NULL,
                    payload_json TEXT NOT NULL,
                    received_at TEXT NOT NULL,
                    processing_status TEXT NOT NULL,
                    processing_latency_ms REAL NOT NULL,
                    result_json TEXT NOT NULL
                )"""
            )
            conn.execute(
                """CREATE TABLE IF NOT EXISTS detector_results (
                    event_id TEXT NOT NULL,
                    session_id TEXT NOT NULL DEFAULT 'legacy_session',
                    detector TEXT NOT NULL,
                    status TEXT NOT NULL,
                    probability REAL,
                    predicted_class INTEGER,
                    risk_level TEXT,
                    model_version TEXT NOT NULL,
                    processing_timestamp TEXT NOT NULL,
                    latency_ms REAL NOT NULL,
                    explanation TEXT,
                    missing_features_json TEXT NOT NULL,
                    explanation_status TEXT NOT NULL DEFAULT 'not_run',
                    explanation_latency_ms REAL NOT NULL DEFAULT 0,
                    shap_base_value REAL,
                    shap_output_value REAL,
                    shap_output_probability REAL,
                    shap_values_json TEXT NOT NULL DEFAULT '[]',
                    PRIMARY KEY (event_id, detector),
                    FOREIGN KEY (event_id) REFERENCES events(event_id)
                )"""
            )
            ev_cols = {row[1] for row in conn.execute("PRAGMA table_info(events)")}
            if "session_id" not in ev_cols:
                conn.execute("ALTER TABLE events ADD COLUMN session_id TEXT NOT NULL DEFAULT 'legacy_session'")

            det_cols = {row[1] for row in conn.execute("PRAGMA table_info(detector_results)")}
            migrations = {
                "session_id": "TEXT NOT NULL DEFAULT 'legacy_session'",
                "explanation_status": "TEXT NOT NULL DEFAULT 'not_run'",
                "explanation_latency_ms": "REAL NOT NULL DEFAULT 0",
                "shap_base_value": "REAL",
                "shap_output_value": "REAL",
                "shap_output_probability": "REAL",
                "shap_values_json": "TEXT NOT NULL DEFAULT '[]'",
            }
            for column, definition in migrations.items():
                if column not in det_cols:
                    conn.execute(f"ALTER TABLE detector_results ADD COLUMN {column} {definition}")

            conn.execute(
                """CREATE TABLE IF NOT EXISTS dead_letters (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT,
                    raw_event TEXT NOT NULL,
                    error TEXT NOT NULL,
                    failed_at TEXT NOT NULL
                )"""
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_session_time ON events(session_id, received_at DESC)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_det_session_status ON detector_results(session_id, detector, status)")
        _db_initialized_for = db_key


def create_stream_session(
    *,
    detector_filter: str = "ALL",
    events_per_second: float = 1.0,
    source_mode: str = "kafka_live",
    label: Optional[str] = None,
) -> str:
    initialize_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    short_id = uuid.uuid4().hex[:8].upper()
    session_id = f"SES-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{short_id[:4]}"
    with _database() as conn:
        count = conn.execute("SELECT COUNT(*) FROM stream_sessions").fetchone()[0] + 1
        session_label = label or f"Stream Session #{count} ({detector_filter})"
        conn.execute(
            """INSERT INTO stream_sessions
               (session_id, label, started_at, ended_at, status, detector_filter, events_per_second,
                source_mode, app_model_version, npa_model_version, mule_model_version, ato_model_version)
               VALUES (?, ?, ?, NULL, 'running', ?, ?, ?, ?, ?, ?, ?)""",
            (
                session_id,
                session_label,
                now_iso,
                detector_filter.upper(),
                float(events_per_second),
                source_mode,
                app_predictor.MODEL_VERSION,
                npa_predictor.MODEL_VERSION,
                mule_predictor.MODEL_VERSION,
                ato_predictor.MODEL_VERSION,
            ),
        )
    return session_id


def finish_stream_session(session_id: Optional[str]) -> None:
    if not session_id:
        return
    initialize_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _database() as conn:
        conn.execute(
            "UPDATE stream_sessions SET status='completed', ended_at=COALESCE(ended_at, ?) WHERE session_id=?",
            (now_iso, session_id),
        )


def _ensure_session_exists(conn: sqlite3.Connection, session_id: str, received_at: str) -> None:
    row = conn.execute("SELECT 1 FROM stream_sessions WHERE session_id=?", (session_id,)).fetchone()
    if not row:
        lbl = "Legacy Stream Session" if session_id == "legacy_session" else f"Session {session_id}"
        conn.execute(
            """INSERT OR IGNORE INTO stream_sessions
               (session_id, label, started_at, ended_at, status, detector_filter, events_per_second,
                source_mode, app_model_version, npa_model_version, mule_model_version, ato_model_version)
               VALUES (?, ?, ?, ?, 'completed', 'ALL', 1.0, 'kafka_live', ?, ?, ?, ?)""",
            (
                session_id,
                lbl,
                received_at,
                received_at,
                app_predictor.MODEL_VERSION,
                npa_predictor.MODEL_VERSION,
                mule_predictor.MODEL_VERSION,
                ato_predictor.MODEL_VERSION,
            ),
        )


def save_processing(result: Dict[str, Any], session_id: Optional[str] = None) -> bool:
    """Persist one event and each event-detector result idempotently, linked to its stream session."""
    initialize_db()
    event = result["event"]
    payload = event.get("payload") or {}
    resolved_session = (
        session_id
        or payload.get("session_id")
        or _active_session_id
        or "legacy_session"
    )
    result["session_id"] = resolved_session

    with _database() as conn:
        _ensure_session_exists(conn, resolved_session, result["processed_at"])
        cursor = conn.execute(
            """INSERT OR IGNORE INTO events
               (event_id, session_id, event_type, event_time, entity_id, source, schema_version,
                simulated_data, payload_json, received_at, processing_status, processing_latency_ms, result_json)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                event["event_id"],
                resolved_session,
                event["event_type"],
                event["event_time"],
                event["entity_id"],
                event["source"],
                event["schema_version"],
                int(event["simulated_data"]),
                json.dumps(payload, default=_json_default),
                result["processed_at"],
                result["event_status"],
                result["processing_latency_ms"],
                json.dumps(result, default=_json_default),
            ),
        )
        if cursor.rowcount == 0:
            return False

        conn.executemany(
            """INSERT OR IGNORE INTO detector_results
               (event_id, session_id, detector, status, probability, predicted_class, risk_level,
                model_version, processing_timestamp, latency_ms, explanation, missing_features_json,
                explanation_status, explanation_latency_ms, shap_base_value, shap_output_value,
                shap_output_probability, shap_values_json)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            [
                (
                    event["event_id"],
                    resolved_session,
                    d["detector"],
                    d["status"],
                    d["probability"],
                    d["predicted_class"],
                    d["risk_level"],
                    d["model_version"],
                    d["processing_timestamp"],
                    d["latency_ms"],
                    d["explanation"],
                    json.dumps(d.get("missing_features", [])),
                    d.get("explainability", {}).get("status", "not_run"),
                    d.get("explainability", {}).get("latency_ms", 0.0),
                    d.get("explainability", {}).get("base_value"),
                    d.get("explainability", {}).get("explained_output"),
                    d.get("explainability", {}).get("explained_probability"),
                    json.dumps(d.get("explainability", {}).get("features", []), default=_json_default),
                )
                for d in result["detections"]
            ],
        )
    return True


def save_dead_letter(raw: Any, error: Any, event_id: Optional[str] = None) -> None:
    initialize_db()
    with _database() as conn:
        conn.execute(
            "INSERT INTO dead_letters(event_id, raw_event, error, failed_at) VALUES(?,?,?,?)",
            (event_id, str(raw), str(error), datetime.now(timezone.utc).isoformat()),
        )


def recent_results(limit: int = 100, session_id: Optional[str] = None) -> List[Dict[str, Any]]:
    initialize_db()
    lim = max(1, min(int(limit), 500))
    with _database() as conn:
        if session_id and session_id.lower() != "all":
            rows = conn.execute(
                "SELECT result_json FROM events WHERE session_id=? ORDER BY received_at DESC LIMIT ?",
                (session_id, lim),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT result_json FROM events ORDER BY received_at DESC LIMIT ?",
                (lim,),
            ).fetchall()
    return [json.loads(row[0]) for row in rows]


def stream_metrics() -> Dict[str, Any]:
    """Return accurate stream metrics (fixes ISO-8601 'T' vs SQLite space comparison bug)."""
    initialize_db()
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
    with _database() as conn:
        statuses = dict(conn.execute("SELECT status, COUNT(*) FROM detector_results GROUP BY status").fetchall())
        events = conn.execute("SELECT COUNT(*), AVG(processing_latency_ms) FROM events").fetchone()
        dead = conn.execute("SELECT COUNT(*) FROM dead_letters").fetchone()[0]
        recent = conn.execute("SELECT COUNT(*) FROM events WHERE received_at >= ?", (cutoff_iso,)).fetchone()[0]
        session_count = conn.execute("SELECT COUNT(*) FROM stream_sessions").fetchone()[0]
    return {
        "events_processed": int(events[0] or 0),
        "events_per_minute": int(recent or 0),
        "average_event_latency_ms": round(float(events[1] or 0.0), 3),
        "detector_success": int(statuses.get("success", 0)),
        "detector_failed": int(statuses.get("failed", 0)),
        "detector_skipped": int(statuses.get("skipped", 0)),
        "detector_insufficient_features": int(statuses.get("insufficient_features", 0)),
        "dead_letter_count": int(dead or 0),
        "sessions_count": int(session_count or 0),
        "active_session_id": _active_session_id,
    }


def list_stream_sessions(limit: int = 30) -> List[Dict[str, Any]]:
    """List previous and active stream sessions with real SQLite aggregates."""
    initialize_db()
    with _database() as conn:
        sessions = conn.execute(
            """SELECT session_id, label, started_at, ended_at, status, detector_filter,
                      events_per_second, source_mode, app_model_version, npa_model_version,
                      mule_model_version, ato_model_version
               FROM stream_sessions
               ORDER BY started_at DESC
               LIMIT ?""",
            (max(1, min(int(limit), 100)),),
        ).fetchall()

        out: List[Dict[str, Any]] = []
        for s in sessions:
            sid = s[0]
            ev_stats = conn.execute(
                "SELECT COUNT(*), AVG(processing_latency_ms), MIN(received_at), MAX(received_at) FROM events WHERE session_id=?",
                (sid,),
            ).fetchone()
            det_rows = conn.execute(
                """SELECT detector, predicted_class, risk_level, probability, latency_ms
                   FROM detector_results
                   WHERE session_id=? AND status='success'""",
                (sid,),
            ).fetchall()

            total_ev = int(ev_stats[0] or 0)
            app_cnt = sum(1 for r in det_rows if r[0] == "APP")
            npa_cnt = sum(1 for r in det_rows if r[0] == "NPA")
            mule_cnt = sum(1 for r in det_rows if r[0] == "MULE")
            ato_cnt = sum(1 for r in det_rows if r[0] == "ATO")
            flagged = sum(1 for r in det_rows if r[1] == 1)
            high_crit = sum(1 for r in det_rows if r[2] in ("HIGH", "CRITICAL"))
            probs = [float(r[3]) for r in det_rows if r[3] is not None]
            avg_prob = round(sum(probs) / len(probs), 4) if probs else 0.0

            dur_sec = 0.0
            try:
                t0 = datetime.fromisoformat(str(s[2]).replace("Z", "+00:00"))
                t1_raw = s[3] or ev_stats[3] or s[2]
                t1 = datetime.fromisoformat(str(t1_raw).replace("Z", "+00:00"))
                dur_sec = round(max(0.0, (t1 - t0).total_seconds()), 1)
            except Exception:
                dur_sec = 0.0

            out.append(
                {
                    "session_id": sid,
                    "label": s[1],
                    "started_at": s[2],
                    "ended_at": s[3],
                    "status": s[4],
                    "detector_filter": s[5],
                    "events_per_second": float(s[6]),
                    "source_mode": s[7],
                    "app_model_version": s[8],
                    "npa_model_version": s[9],
                    "mule_model_version": s[10] if len(s) > 10 else mule_predictor.MODEL_VERSION,
                    "ato_model_version": s[11] if len(s) > 11 else ato_predictor.MODEL_VERSION,
                    "total_events": total_ev,
                    "app_events": app_cnt,
                    "npa_events": npa_cnt,
                    "mule_events": mule_cnt,
                    "ato_events": ato_cnt,
                    "flagged_alerts": flagged,
                    "high_critical_alerts": high_crit,
                    "avg_risk_score": round(avg_prob * 100.0, 2),
                    "avg_latency_ms": round(float(ev_stats[1] or 0.0), 2),
                    "duration_sec": dur_sec,
                }
            )
    return out


def get_session_analytics(session_id: str = "latest", domain: str = "ALL") -> Dict[str, Any]:
    """Compute complete chart & KPI analytics for a specific previous stream session or all sessions."""
    initialize_db()
    sessions = list_stream_sessions(limit=30)
    dom = (domain or "ALL").upper()

    selected_session: Optional[Dict[str, Any]] = None
    target_sid = session_id
    if session_id == "latest":
        selected_session = sessions[0] if sessions else None
        target_sid = selected_session["session_id"] if selected_session else "all"
    elif session_id.lower() != "all":
        selected_session = next((s for s in sessions if s["session_id"] == session_id), None)

    with _database() as conn:
        params: List[Any] = []
        where_clauses = ["d.status = 'success'"]
        if target_sid and target_sid.lower() != "all":
            where_clauses.append("d.session_id = ?")
            params.append(target_sid)
        if dom in ("APP", "NPA", "MULE", "ATO"):
            where_clauses.append("d.detector = ?")
            params.append(dom)

        query = f"""
            SELECT e.event_id, e.session_id, e.event_type, e.entity_id, e.received_at,
                   e.processing_latency_ms, d.detector, d.probability, d.predicted_class,
                   d.risk_level, d.model_version, d.latency_ms, d.explanation_latency_ms,
                   e.payload_json
            FROM events e
            JOIN detector_results d ON e.event_id = d.event_id
            WHERE {' AND '.join(where_clauses)}
            ORDER BY e.received_at ASC
        """
        rows = conn.execute(query, params).fetchall()

    total_events = len(rows)
    flagged_rows = [r for r in rows if r[8] == 1]
    high_crit_rows = [r for r in rows if r[9] in ("HIGH", "CRITICAL")]
    probs = [float(r[7]) for r in rows if r[7] is not None]
    latencies = [float(r[5]) for r in rows if r[5] is not None]

    avg_risk_pct = round((sum(probs) / len(probs)) * 100.0, 2) if probs else 0.0
    avg_latency_ms = round(sum(latencies) / len(latencies), 2) if latencies else 0.0

    # Risk-level distribution (for Donut chart)
    risk_counts = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0}
    for r in rows:
        lvl = str(r[9] or "LOW").upper()
        if lvl in risk_counts:
            risk_counts[lvl] += 1

    # Bucketed timeline (up to 12 chronological slices for crisp area/line charts + sparklines)
    timeline: List[Dict[str, Any]] = []
    if rows:
        bucket_count = min(12, max(4, total_events // 4)) if total_events >= 8 else max(1, total_events)
        chunk_size = max(1, (total_events + bucket_count - 1) // bucket_count)
        for b_idx in range(0, total_events, chunk_size):
            chunk = rows[b_idx : b_idx + chunk_size]
            c_probs = [float(x[7]) * 100.0 for x in chunk if x[7] is not None]
            c_lats = [float(x[5]) for x in chunk if x[5] is not None]
            t_lbl = f"T{len(timeline) + 1}"
            try:
                dt = datetime.fromisoformat(str(chunk[0][4]).replace("Z", "+00:00"))
                t_lbl = dt.strftime("%H:%M:%S")
            except Exception:
                pass
            timeline.append(
                {
                    "bucket": t_lbl,
                    "events": len(chunk),
                    "alerts": sum(1 for x in chunk if x[8] == 1),
                    "high_critical": sum(1 for x in chunk if x[9] in ("HIGH", "CRITICAL")),
                    "app_events": sum(1 for x in chunk if x[6] == "APP"),
                    "npa_events": sum(1 for x in chunk if x[6] == "NPA"),
                    "mule_events": sum(1 for x in chunk if x[6] == "MULE"),
                    "ato_events": sum(1 for x in chunk if x[6] == "ATO"),
                    "avg_risk_score": round(sum(c_probs) / len(c_probs), 2) if c_probs else 0.0,
                    "avg_latency_ms": round(sum(c_lats) / len(c_lats), 2) if c_lats else 0.0,
                }
            )

    # Model breakdown (APP FL vs NPA FL vs MULE RF vs ATO XGB)
    model_breakdown = []
    for det, m_ver, f_cnt, thresh in (
        ("APP", app_predictor.MODEL_VERSION, len(app_predictor.APP_FEATURES), app_predictor.OPERATING_THRESHOLD),
        ("NPA", npa_predictor.MODEL_VERSION, len(npa_predictor.NPA_FEATURES), npa_predictor.OPERATING_THRESHOLD),
        ("MULE", mule_predictor.MODEL_VERSION, len(mule_predictor.MULE_FEATURES), mule_predictor.OPERATING_THRESHOLD),
        ("ATO", ato_predictor.MODEL_VERSION, len(ato_predictor.ATO_FEATURES), ato_predictor.OPERATING_THRESHOLD),
    ):
        d_rows = [r for r in rows if r[6] == det]
        d_cnt = len(d_rows)
        d_flagged = sum(1 for r in d_rows if r[8] == 1)
        d_high = sum(1 for r in d_rows if r[9] in ("HIGH", "CRITICAL"))
        d_probs = [float(r[7]) * 100.0 for r in d_rows if r[7] is not None]
        d_lats = [float(r[11]) for r in d_rows if r[11] is not None]
        model_breakdown.append(
            {
                "detector": det,
                "model_version": m_ver,
                "feature_count": f_cnt,
                "operating_threshold": thresh,
                "events": d_cnt,
                "share_pct": round((d_cnt / total_events) * 100.0, 1) if total_events else 0.0,
                "flagged_alerts": d_flagged,
                "flag_rate_pct": round((d_flagged / d_cnt) * 100.0, 1) if d_cnt else 0.0,
                "high_critical": d_high,
                "avg_risk_score": round(sum(d_probs) / len(d_probs), 2) if d_probs else 0.0,
                "avg_latency_ms": round(sum(d_lats) / len(d_lats), 2) if d_lats else 0.0,
            }
        )

    # Bank distribution across stream records
    bank_counts: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        bank = "client_1"
        try:
            pl = json.loads(r[13]) if r[13] else {}
            bank = str(pl.get("bank_id") or "client_1")
        except Exception:
            pass
        entry = bank_counts.setdefault(bank, {"bank_id": bank, "events": 0, "alerts": 0, "high_critical": 0})
        entry["events"] += 1
        if r[8] == 1:
            entry["alerts"] += 1
        if r[9] in ("HIGH", "CRITICAL"):
            entry["high_critical"] += 1

    # Recent flagged alerts & latest monitored events
    recent_alerts = [
        {
            "event_id": r[0],
            "session_id": r[1],
            "event_type": r[2],
            "entity_id": r[3],
            "received_at": r[4],
            "detector": r[6],
            "model_version": r[10],
            "probability": round(float(r[7]), 6),
            "risk_score_pct": round(float(r[7]) * 100.0, 2),
            "risk_level": r[9],
            "predicted_class": int(r[8]),
        }
        for r in reversed(flagged_rows[-12:])
    ]

    recent_events = [
        {
            "event_id": r[0],
            "session_id": r[1],
            "event_type": r[2],
            "entity_id": r[3],
            "received_at": r[4],
            "detector": r[6],
            "model_version": r[10],
            "probability": round(float(r[7]), 6),
            "risk_score_pct": round(float(r[7]) * 100.0, 2),
            "risk_level": r[9],
            "predicted_class": int(r[8]),
            "latency_ms": round(float(r[5]), 2),
        }
        for r in reversed(rows[-15:])
    ]

    return {
        "selected_session_id": target_sid,
        "selected_session": selected_session,
        "domain_filter": dom,
        "sessions_available": len(sessions),
        "sessions": sessions,
        "kpis": {
            "monitored_events": total_events,
            "flagged_alerts": len(flagged_rows),
            "flag_rate_pct": round((len(flagged_rows) / total_events) * 100.0, 2) if total_events else 0.0,
            "high_critical_alerts": len(high_crit_rows),
            "avg_risk_score": avg_risk_pct,
            "avg_latency_ms": avg_latency_ms,
        },
        "risk_distribution": [
            {"level": lvl, "count": cnt, "share_pct": round((cnt / total_events) * 100.0, 1) if total_events else 0.0}
            for lvl, cnt in risk_counts.items()
        ],
        "timeline": timeline,
        "model_breakdown": model_breakdown,
        "bank_breakdown": sorted(bank_counts.values(), key=lambda x: x["bank_id"]),
        "recent_alerts": recent_alerts,
        "recent_events": recent_events,
    }


def _json_default(value: Any) -> Any:
    if hasattr(value, "item"):
        return value.item()
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _make_event(event_type: str, entity_id: str, payload: Dict[str, Any], source: str, simulated: bool = True) -> Dict[str, Any]:
    return {
        "event_id": str(uuid.uuid4()),
        "event_type": event_type,
        "event_time": datetime.now(timezone.utc).isoformat(),
        "entity_id": entity_id,
        "source": source,
        "schema_version": "1.0",
        "payload": payload,
        "simulated_data": simulated,
    }


def generate_replay_event(detector: str = "ALL", session_id: Optional[str] = None) -> Dict[str, Any]:
    """Build a versioned event from the unified preprocessed APP + NPA + MULE + ATO streaming dataset."""
    dom = (detector or "ALL").upper()
    if dom not in ("ALL", "APP", "NPA", "MULE", "ATO"):
        dom = "ALL"
    rec = next_stream_record(dom, randomize=True)
    payload: Dict[str, Any] = {
        "record_id": rec["record_id"],
        "bank_id": rec["bank_id"],
        "feature_schema_id": rec["feature_schema_id"],
        "model_features": rec["model_features"],
    }
    if session_id:
        payload["session_id"] = session_id
    return _make_event(rec["event_type"], rec["entity_id"], payload, rec["source"], simulated=True)


def run_local_fl_stream_session(
    *,
    count: int = 48,
    detector: str = "ALL",
    label: Optional[str] = None,
    source_mode: str = "local_fl_batch",
) -> Dict[str, Any]:
    """Run a deterministic local batch through the exact same unified dataset + Feature-Match Orchestrator + SQLite store."""
    initialize_db()
    n = max(4, min(int(count), 250))
    dom = (detector or "ALL").upper()
    if dom not in ("ALL", "APP", "NPA", "MULE", "ATO"):
        raise ValueError("detector must be ALL, APP, NPA, MULE, or ATO")

    sid = create_stream_session(detector_filter=dom, events_per_second=1.0, source_mode=source_mode, label=label)
    processed = 0
    flagged = 0
    cycle_domains = ("APP", "NPA", "MULE", "ATO")
    for idx in range(n):
        pick_dom = dom if dom != "ALL" else cycle_domains[idx % 4]
        ev = generate_replay_event(pick_dom, session_id=sid)
        validate_event(ev)
        res = process_event(ev)
        status_list = [d["status"] for d in res["detections"]]
        res["event_status"] = (
            "success"
            if "success" in status_list
            else "failed"
            if "failed" in status_list
            else "insufficient_features"
            if "insufficient_features" in status_list
            else "skipped"
        )
        if save_processing(res, session_id=sid):
            processed += 1
            if any(d.get("predicted_class") == 1 for d in res["detections"] if d.get("status") == "success"):
                flagged += 1
    finish_stream_session(sid)
    return {"session_id": sid, "processed_events": processed, "flagged_alerts": flagged, "detector": dom}


def _new_producer() -> Any:
    if KafkaProducer is None:
        raise RuntimeError("kafka-python is not installed. Run: pip install kafka-python")
    return KafkaProducer(
        bootstrap_servers=BROKER,
        key_serializer=lambda k: k.encode("utf-8") if isinstance(k, str) else k,
        value_serializer=lambda value: json.dumps(value, default=_json_default).encode("utf-8"),
        retries=5,
        acks="all",
    )


def _get_http_producer() -> KafkaProducer:
    global _http_producer
    with _http_producer_lock:
        if _http_producer is None:
            _http_producer = _new_producer()
        return _http_producer


def publish_event(event: Dict[str, Any]) -> str:
    validate_event(event)
    global _http_producer
    try:
        producer = _get_http_producer()
        producer.send(TOPIC, key=event.get("entity_id") or event["event_id"], value=event).get(timeout=15)
    except Exception:
        with _http_producer_lock:
            if _http_producer is not None:
                try:
                    _http_producer.close()
                except Exception:
                    pass
                _http_producer = None
        raise
    _log(
        "event_published",
        event_id=event["event_id"],
        event_type=event["event_type"],
        source=event["source"],
        simulated_data=event["simulated_data"],
    )
    return event["event_id"]


def _handle_message(raw: bytes, producer: Any) -> str:
    event_id = None
    try:
        event = json.loads(raw.decode("utf-8"))
        event_id = event.get("event_id") if isinstance(event, dict) else None
        validate_event(event)
    except Exception as exc:
        save_dead_letter(raw.decode("utf-8", errors="replace"), exc, event_id)
        producer.send(
            DEAD_LETTER_TOPIC,
            {
                "event_id": event_id,
                "raw_event": raw.decode("utf-8", errors="replace"),
                "error": str(exc),
                "failed_at": datetime.now(timezone.utc).isoformat(),
            },
        ).get(timeout=15)
        _log("dead_lettered", event_id=event_id, error=str(exc))
        return "dead_letter"

    try:
        result = process_event(event)
    except ValueError as exc:
        save_dead_letter(raw.decode("utf-8", errors="replace"), exc, event_id)
        producer.send(
            DEAD_LETTER_TOPIC,
            {
                "event_id": event_id,
                "raw_event": raw.decode("utf-8", errors="replace"),
                "error": str(exc),
                "failed_at": datetime.now(timezone.utc).isoformat(),
            },
        ).get(timeout=15)
        _log("dead_lettered", event_id=event_id, error=str(exc))
        return "dead_letter"

    status_list = [d["status"] for d in result["detections"]]
    result["event_status"] = (
        "success"
        if "success" in status_list
        else "failed"
        if "failed" in status_list
        else "insufficient_features"
        if "insufficient_features" in status_list
        else "skipped"
    )
    if not save_processing(result):
        _log("duplicate_event", event_id=event["event_id"], event_type=event["event_type"])
        return "duplicate"
    producer.send(RESULT_TOPIC, result).get(timeout=15)
    _log(
        "event_processed",
        event_id=event["event_id"],
        session_id=result.get("session_id"),
        event_type=event["event_type"],
        detector_statuses=status_list,
        feature_routing=(result.get("feature_routing") or {}).get("routing_summary"),
        latency_ms=result["processing_latency_ms"],
    )
    return "processed"


def publish_forever(events_per_second: float = 1.0, detector: str = "ALL", session_id: Optional[str] = None) -> None:
    while not _producer_stop.is_set():
        producer = None
        try:
            producer = _new_producer()
            _set_state("producer", "connected")
            delay = 1.0 / events_per_second
            while not _producer_stop.is_set():
                event = generate_replay_event(detector, session_id=session_id)
                producer.send(TOPIC, key=event.get("entity_id") or event["event_id"], value=event).get(timeout=15)
                _log(
                    "event_published",
                    event_id=event["event_id"],
                    session_id=session_id,
                    event_type=event["event_type"],
                    source=event["source"],
                    simulated_data=True,
                )
                _producer_stop.wait(delay)
        except Exception as exc:
            _set_state("producer", "retrying", exc)
            _log("producer_retry", broker=BROKER, error=str(exc))
            _producer_stop.wait(2)
        finally:
            if producer is not None:
                producer.close()
    _set_state("producer", "stopped")


def consume_forever() -> None:
    while not _stop.is_set():
        consumer = producer = None
        try:
            if KafkaConsumer is None:
                raise RuntimeError("kafka-python is not installed. Run: pip install kafka-python")
            consumer = KafkaConsumer(
                TOPIC,
                bootstrap_servers=BROKER,
                auto_offset_reset="earliest",
                enable_auto_commit=False,
                value_deserializer=None,
                consumer_timeout_ms=1000,
                group_id=CONSUMER_GROUP,
            )
            producer = _new_producer()
            _set_state("consumer", "connected")
            while not _stop.is_set():
                for message in consumer:
                    if _stop.is_set():
                        break
                    _handle_message(message.value, producer)
                    consumer.commit()
        except Exception as exc:
            _set_state("consumer", "retrying", exc)
            _log("consumer_retry", broker=BROKER, error=str(exc))
            _stop.wait(2)
        finally:
            if consumer is not None:
                consumer.close()
            if producer is not None:
                producer.close()
    _set_state("consumer", "stopped")


def start_consumer() -> bool:
    global _consumer_thread
    if _consumer_thread and _consumer_thread.is_alive():
        return False
    _stop.clear()
    _consumer_thread = threading.Thread(target=consume_forever, daemon=True, name="safari-kafka-consumer")
    _consumer_thread.start()
    return True


def stop_consumer() -> None:
    _stop.set()


def start_producer(events_per_second: float = 1.0, detector: str = "ALL") -> Dict[str, Any]:
    global _producer_thread, _active_session_id
    detector = (detector or "ALL").upper()
    if detector not in {"ALL", "APP", "NPA", "MULE", "ATO"}:
        raise ValueError("detector must be ALL, APP, NPA, MULE, or ATO")
    if not 0.1 <= float(events_per_second) <= 20:
        raise ValueError("events_per_second must be between 0.1 and 20")
    if _producer_thread and _producer_thread.is_alive():
        return {"started": False, "session_id": _active_session_id}
    _active_session_id = create_stream_session(
        detector_filter=detector,
        events_per_second=float(events_per_second),
        source_mode="kafka_live",
    )
    _producer_stop.clear()
    _producer_thread = threading.Thread(
        target=publish_forever,
        args=(float(events_per_second), detector, _active_session_id),
        daemon=True,
        name="safari-kafka-producer",
    )
    _producer_thread.start()
    return {"started": True, "session_id": _active_session_id}


def stop_producer() -> Optional[str]:
    global _active_session_id
    _producer_stop.set()
    sid = _active_session_id
    if sid:
        finish_stream_session(sid)
    _active_session_id = None
    return sid
