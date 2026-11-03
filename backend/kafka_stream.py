"""Kafka event transport, replay generation, persistence, and metrics."""

import json
import logging
import os
import random
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from kafka import KafkaConsumer, KafkaProducer

from backend import app_predictor, ato_predictor, npa_predictor
from backend.event_schema import EventValidationError, validate_event
from backend.orchestrator import process_event

BASE_DIR = Path(__file__).resolve().parent.parent
BROKER = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "127.0.0.1:9092")
TOPIC = os.getenv("KAFKA_TRANSACTION_TOPIC", "safari-business-events")
RESULT_TOPIC = os.getenv("KAFKA_RESULT_TOPIC", "safari-results")
DEAD_LETTER_TOPIC = os.getenv("KAFKA_DEAD_LETTER_TOPIC", "safari-dead-letter")
CONSUMER_GROUP = os.getenv("KAFKA_CONSUMER_GROUP", "safari-orchestrator-v1")
DB_PATH = Path(os.getenv("SAFARI_STREAM_DB", BASE_DIR / "data" / "safari_stream.db"))
_consumer_thread = None
_stop = threading.Event()
_producer_thread = None
_producer_stop = threading.Event()
_state_lock = threading.Lock()
_worker_state = {"producer": "stopped", "consumer": "stopped", "last_error": None}
logger = logging.getLogger("safari.stream")
logger.setLevel(logging.INFO)


@contextmanager
def _database():
    connection = sqlite3.connect(DB_PATH)
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _set_state(worker, state, error=None):
    with _state_lock:
        _worker_state[worker] = state
        if error is not None:
            _worker_state["last_error"] = str(error)
        elif state == "connected":
            _worker_state["last_error"] = None


def stream_status():
    with _state_lock:
        return {**_worker_state, "broker": BROKER,
                "producer_alive": bool(_producer_thread and _producer_thread.is_alive()),
                "consumer_alive": bool(_consumer_thread and _consumer_thread.is_alive())}


def _log(action, **fields):
    logger.info(json.dumps({"action": action, "timestamp": datetime.now(timezone.utc).isoformat(), **fields},
                           default=str))


def initialize_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with _database() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS events (
            event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, event_time TEXT NOT NULL,
            entity_id TEXT, source TEXT NOT NULL, schema_version TEXT NOT NULL,
            simulated_data INTEGER NOT NULL, payload_json TEXT NOT NULL,
            received_at TEXT NOT NULL, processing_status TEXT NOT NULL,
            processing_latency_ms REAL NOT NULL, result_json TEXT NOT NULL
        )""")
        conn.execute("""CREATE TABLE IF NOT EXISTS detector_results (
            event_id TEXT NOT NULL, detector TEXT NOT NULL, status TEXT NOT NULL,
            probability REAL, predicted_class INTEGER, risk_level TEXT,
            model_version TEXT NOT NULL, processing_timestamp TEXT NOT NULL,
            latency_ms REAL NOT NULL, explanation TEXT, missing_features_json TEXT NOT NULL,
            explanation_status TEXT NOT NULL DEFAULT 'not_run',
            explanation_latency_ms REAL NOT NULL DEFAULT 0,
            shap_base_value REAL,
            shap_output_value REAL,
            shap_output_probability REAL,
            shap_values_json TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY (event_id, detector),
            FOREIGN KEY (event_id) REFERENCES events(event_id)
        )""")
        existing_columns = {row[1] for row in conn.execute("PRAGMA table_info(detector_results)")}
        migrations = {
            "explanation_status": "TEXT NOT NULL DEFAULT 'not_run'",
            "explanation_latency_ms": "REAL NOT NULL DEFAULT 0",
            "shap_base_value": "REAL",
            "shap_output_value": "REAL",
            "shap_output_probability": "REAL",
            "shap_values_json": "TEXT NOT NULL DEFAULT '[]'",
        }
        for column, definition in migrations.items():
            if column not in existing_columns:
                conn.execute(f"ALTER TABLE detector_results ADD COLUMN {column} {definition}")
        conn.execute("""CREATE TABLE IF NOT EXISTS dead_letters (
            id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT, raw_event TEXT NOT NULL,
            error TEXT NOT NULL, failed_at TEXT NOT NULL
        )""")


def save_processing(result):
    """Persist one event and each event-detector result exactly once."""
    initialize_db()
    event = result["event"]
    with _database() as conn:
        cursor = conn.execute("""INSERT OR IGNORE INTO events
            (event_id,event_type,event_time,entity_id,source,schema_version,simulated_data,
             payload_json,received_at,processing_status,processing_latency_ms,result_json)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""", (
                event["event_id"], event["event_type"], event["event_time"], event["entity_id"],
                event["source"], event["schema_version"], int(event["simulated_data"]),
                json.dumps(event["payload"], default=_json_default), result["processed_at"],
                result["event_status"], result["processing_latency_ms"],
                json.dumps(result, default=_json_default),
            ))
        if cursor.rowcount == 0:
            return False
        conn.executemany("""INSERT OR IGNORE INTO detector_results
            (event_id,detector,status,probability,predicted_class,risk_level,model_version,
             processing_timestamp,latency_ms,explanation,missing_features_json,
             explanation_status,explanation_latency_ms,shap_base_value,shap_output_value,
             shap_output_probability,shap_values_json)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", [(
                event["event_id"], detection["detector"], detection["status"],
                detection["probability"], detection["predicted_class"], detection["risk_level"],
                detection["model_version"], detection["processing_timestamp"],
                detection["latency_ms"], detection["explanation"],
                json.dumps(detection.get("missing_features", [])),
                detection.get("explainability", {}).get("status", "not_run"),
                detection.get("explainability", {}).get("latency_ms", 0.0),
                detection.get("explainability", {}).get("base_value"),
                detection.get("explainability", {}).get("explained_output"),
                detection.get("explainability", {}).get("explained_probability"),
                json.dumps(detection.get("explainability", {}).get("features", []), default=_json_default),
            ) for detection in result["detections"]])
    return True


def save_dead_letter(raw, error, event_id=None):
    initialize_db()
    with _database() as conn:
        conn.execute("INSERT INTO dead_letters(event_id,raw_event,error,failed_at) VALUES(?,?,?,?)",
                     (event_id, str(raw), str(error), datetime.now(timezone.utc).isoformat()))


def recent_results(limit=100):
    initialize_db()
    with _database() as conn:
        rows = conn.execute("SELECT result_json FROM events ORDER BY received_at DESC LIMIT ?",
                            (max(1, min(int(limit), 500)),)).fetchall()
    return [json.loads(row[0]) for row in rows]


def stream_metrics():
    initialize_db()
    with _database() as conn:
        statuses = dict(conn.execute("SELECT status,COUNT(*) FROM detector_results GROUP BY status").fetchall())
        events = conn.execute("SELECT COUNT(*),AVG(processing_latency_ms) FROM events").fetchone()
        dead = conn.execute("SELECT COUNT(*) FROM dead_letters").fetchone()[0]
        recent = conn.execute("SELECT COUNT(*) FROM events WHERE received_at >= datetime('now','-60 seconds')").fetchone()[0]
    return {"events_processed": events[0], "events_per_minute": recent,
            "average_event_latency_ms": round(events[1] or 0, 3),
            "detector_success": statuses.get("success", 0),
            "detector_failed": statuses.get("failed", 0),
            "detector_skipped": statuses.get("skipped", 0),
            "detector_insufficient_features": statuses.get("insufficient_features", 0),
            "dead_letter_count": dead}


def _json_default(value):
    if hasattr(value, "item"):
        return value.item()
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _make_event(event_type, entity_id, payload, source, simulated=True):
    return {"event_id": str(uuid.uuid4()), "event_type": event_type,
            "event_time": datetime.now(timezone.utc).isoformat(), "entity_id": entity_id,
            "source": source, "schema_version": "1.0", "payload": payload,
            "simulated_data": simulated}


def generate_replay_event(detector="ALL"):
    sources = {"APP": len(app_predictor.df), "ATO": len(ato_predictor.X_test),
               "NPA": len(npa_predictor.df)}
    candidates = [detector] if detector != "ALL" else list(sources)
    selected = random.choice(candidates)
    index = random.randrange(sources[selected])
    if selected == "APP":
        kind = "payment.initiated"
        features = app_predictor.df.iloc[index][app_predictor.APP_FEATURES].to_dict()
        payload = {"replay_detector": "APP", "source_row": index,
                   "feature_schema_id": "app_ablated_39_v1",
                   "model_features": features}
    elif selected == "ATO":
        # ATO uses a transaction-behaviour feature vector, so it is replayed
        # as a payment event with explicit sender/device/location context.
        kind = "payment.initiated"
        features = ato_predictor.X_test[index].tolist()
        payload = {"replay_detector": "ATO", "source_row": index,
                   "account_activity_context": {
                       "feature_schema_id": "ato_X_test_v1",
                       "model_features": features,
                   }}
    else:
        kind = "loan.application_submitted"
        categorical = npa_predictor.NPA_CATEGORICAL_FEATURES
        valid_rows = npa_predictor.df[categorical].notna().all(axis=1).to_numpy().nonzero()[0]
        index = int(random.choice(valid_rows))
        features = npa_predictor.df.iloc[index][npa_predictor.NPA_FEATURES].to_dict()
        payload = {"replay_detector": "NPA", "source_row": index,
                   "feature_schema_id": "npa_processed_35_v1",
                   "model_features": features}
    return _make_event(kind, f"REPLAY-{selected}-{index}", payload,
                       f"dataset_replay:{selected}", simulated=True)


def _new_producer():
    return KafkaProducer(bootstrap_servers=BROKER,
                         value_serializer=lambda value: json.dumps(value, default=_json_default).encode("utf-8"),
                         retries=5, acks="all")


def publish_event(event):
    validate_event(event)
    producer = _new_producer()
    try:
        producer.send(TOPIC, event).get(timeout=15)
    finally:
        producer.close()
    _log("event_published", event_id=event["event_id"], event_type=event["event_type"],
         source=event["source"], simulated_data=event["simulated_data"])
    return event["event_id"]


def _handle_message(raw, producer):
    event_id = None
    try:
        event = json.loads(raw.decode("utf-8"))
        event_id = event.get("event_id") if isinstance(event, dict) else None
        validate_event(event)
    except Exception as exc:
        save_dead_letter(raw.decode("utf-8", errors="replace"), exc, event_id)
        producer.send(DEAD_LETTER_TOPIC, {"event_id": event_id, "raw_event": raw.decode("utf-8", errors="replace"),
                                          "error": str(exc), "failed_at": datetime.now(timezone.utc).isoformat()}).get(timeout=15)
        _log("dead_lettered", event_id=event_id, error=str(exc))
        return "dead_letter"
    try:
        result = process_event(event)
    except ValueError as exc:
        save_dead_letter(raw.decode("utf-8", errors="replace"), exc, event_id)
        producer.send(DEAD_LETTER_TOPIC, {"event_id": event_id,
            "raw_event": raw.decode("utf-8", errors="replace"), "error": str(exc),
            "failed_at": datetime.now(timezone.utc).isoformat()}).get(timeout=15)
        _log("dead_lettered", event_id=event_id, error=str(exc))
        return "dead_letter"
    status_list = [d["status"] for d in result["detections"]]
    result["event_status"] = ("success" if "success" in status_list else
                              "failed" if "failed" in status_list else
                              "insufficient_features" if "insufficient_features" in status_list else "skipped")
    if not save_processing(result):
        _log("duplicate_event", event_id=event["event_id"], event_type=event["event_type"])
        return "duplicate"
    producer.send(RESULT_TOPIC, result).get(timeout=15)
    _log("event_processed", event_id=event["event_id"], event_type=event["event_type"],
         detector_statuses=status_list, latency_ms=result["processing_latency_ms"])
    return "processed"


def publish_forever(events_per_second=1.0, detector="ALL"):
    while not _producer_stop.is_set():
        producer = None
        try:
            producer = _new_producer()
            _set_state("producer", "connected")
            delay = 1.0 / events_per_second
            while not _producer_stop.is_set():
                event = generate_replay_event(detector)
                producer.send(TOPIC, event).get(timeout=15)
                _log("event_published", event_id=event["event_id"], event_type=event["event_type"],
                     source=event["source"], simulated_data=True)
                _producer_stop.wait(delay)
        except Exception as exc:
            _set_state("producer", "retrying", exc)
            _log("producer_retry", broker=BROKER, error=str(exc))
            _producer_stop.wait(2)
        finally:
            if producer is not None:
                producer.close()
    _set_state("producer", "stopped")


def consume_forever():
    while not _stop.is_set():
        consumer = producer = None
        try:
            consumer = KafkaConsumer(TOPIC, bootstrap_servers=BROKER,
                auto_offset_reset="earliest", enable_auto_commit=False,
                value_deserializer=None, consumer_timeout_ms=1000, group_id=CONSUMER_GROUP)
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


def start_consumer():
    global _consumer_thread
    if _consumer_thread and _consumer_thread.is_alive():
        return False
    _stop.clear()
    _consumer_thread = threading.Thread(target=consume_forever, daemon=True, name="safari-kafka-consumer")
    _consumer_thread.start()
    return True


def stop_consumer():
    _stop.set()


def start_producer(events_per_second=1.0, detector="ALL"):
    global _producer_thread
    detector = detector.upper()
    if detector not in {"ALL", "APP", "ATO", "NPA"}:
        raise ValueError("detector must be ALL, APP, ATO, or NPA")
    if not 0.1 <= float(events_per_second) <= 20:
        raise ValueError("events_per_second must be between 0.1 and 20")
    if _producer_thread and _producer_thread.is_alive():
        return False
    _producer_stop.clear()
    _producer_thread = threading.Thread(target=publish_forever,
        args=(float(events_per_second), detector), daemon=True, name="safari-kafka-producer")
    _producer_thread.start()
    return True


def stop_producer():
    _producer_stop.set()
