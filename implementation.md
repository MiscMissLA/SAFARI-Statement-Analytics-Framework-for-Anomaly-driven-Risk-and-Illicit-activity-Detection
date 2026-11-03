# SAFARI implementation

## Implemented components

| Area | Implementation |
| --- | --- |
| API | FastAPI in `backend/app.py` |
| Dashboard | Static HTML, CSS, and JavaScript in `frontend/`, served at `/ui/` by FastAPI |
| Event contract | Versioned JSON validation in `backend/event_schema.py` |
| Routing and scoring | `backend/orchestrator.py` |
| Event transport | Local Kafka producer and consumer in `backend/kafka_stream.py` |
| Persistence | SQLite at `data/safari_stream.db` |
| APP model | LightGBM artifact, 39 features |
| ATO model | XGBoost artifact, 34 ordered numeric features |
| NPA model | XGBoost artifact, 35 named features |
| Explainability | Reused TreeSHAP explainers for APP and verified NPA inputs; ATO remains unsupported |
| Tests | Sixteen pipeline and explainability tests |

## Dataset replay

The stream is intentionally dataset replay only. The former synthetic-business mode has been removed from the producer and the dashboard.

`generate_replay_event()` reads a row from the matching processed dataset and attaches only the feature schema expected by the saved model. The producer accepts `APP`, `ATO`, `NPA`, or `ALL`; `ALL` chooses one of the three models each cycle.

ATO is now replayed as a `payment.initiated` event because its feature vector represents transaction behaviour: amount, sender/receiver history, device, IP, location, velocity, and spending deviation. It is stored in `payload.account_activity_context`.

## Validation and failure behaviour

The event schema checks the event ID, event type, timezone-aware timestamp, entity ID, source, schema version, payload, and `simulated_data` flag.

Before invoking a model, the orchestrator checks its feature schema and required feature values. A record with incomplete evidence is stored as `insufficient_features`; the pipeline does not fabricate values to force a prediction. Events that fail JSON or schema validation are recorded in SQLite and published to the Kafka dead-letter topic.

Persistence is idempotent. An event ID is stored once, and duplicate Kafka delivery does not create another event or detector result.

## Dashboard behaviour

`SIMULATE EVENT` remains a one-off model test and rotates through the standalone predictors. `START EVENT STREAM` starts the Kafka consumer and the dataset replay producer.

The stream dashboard displays the latest result, appends event rows, and reports event rate, successful scores, failed scores, insufficient-feature results, and dead-letter count. WebSocket delivery is backed by result polling to keep the interface updated if a browser blocks the socket.

## API summary

| Endpoint | Purpose |
| --- | --- |
| `GET /` | Health check |
| `GET /ui/` | Dashboard |
| `POST /events` | Validate and publish one externally supplied event |
| `POST /stream/consumer/start` / `stop` | Manage the Kafka consumer |
| `POST /stream/producer/start?events_per_second=1&detector=ALL` | Start dataset replay |
| `POST /stream/producer/stop` | Stop dataset replay |
| `GET /stream/status` | Producer/consumer state and broker address |
| `GET /stream/metrics` | Processing metrics |
| `GET /stream/results` | Persisted result history |
| `WS /ws/events` | Dashboard event updates |

## Run locally

From `D:\safari` in the `safari` Conda environment:

```powershell
docker compose up -d
C:\Users\diyak\anaconda3\envs\safari\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/ui/` and choose **Start Event Stream**.

Run the pipeline tests with:

```powershell
C:\Users\diyak\anaconda3\envs\safari\python.exe -m unittest tests.test_event_pipeline -v
```

## Current limitations and next implementation step

The current replay events contain preprocessed dataset rows, so the saved models can score them correctly. A real banking deployment still needs model-specific preprocessing that converts raw payment and loan records into the required historical features before event scoring.

APP and NPA provide genuine per-event TreeSHAP explanations in raw-margin/log-odds space. NPA preprocessing was verified against `npa_dataset-2 (2).ipynb`: its `LabelEncoder` category order matches the processed NPA table used for replay. The ATO feature names and original training encoder should still be preserved as versioned preprocessing artifacts before enabling ATO explanations. Mule detection, analyst case management, PostgreSQL/Redis feature storage, and federated learning are not implemented in the active code path.
