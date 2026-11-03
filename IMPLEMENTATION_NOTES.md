# SAFARI event pipeline: implementation and limits

## Existing project architecture

SAFARI is a Python/FastAPI prototype with a browser dashboard, local processed datasets, and saved model artifacts.

- **APP:** LightGBM payment model, `model_ablated.pkl`, with 39 named features. The saved LightGBM artifact contains the categorical vocabularies needed for `type`, `salary_band`, `employment_status`, and `cop_result`.
- **ATO:** XGBoost model, `xgboost_improved_fraud_model.json`, with 34 inputs, paired with `X_test.npy`. The test matrix is already model-ready, but its feature names and training encoder are not stored in this repository.
- **NPA:** XGBoost model, `safari_npa_xgboost_35_features.pkl`, with 35 named features, paired with `processed_npa_data_bureau.pkl`.
- **Mule:** files and a separate predictor exist, but Mule is deliberately excluded from this phase. No SHAP or federated learning was added.
- The README describes additional planned systems, including Redis/PostgreSQL, Flower, and analyst workflows. Those are not implemented in the code inspected here. Its development-status section is behind the current code.

The original one-off **SIMULATE EVENT** request remains separate as a manual test action. It rotates through one detector at a time; event-driven production routing is handled by the orchestrator.

## Errors found and fixes

1. APP Kafka messages were converted to a pandas Series, losing the one-row DataFrame and LightGBM categorical dtypes. LightGBM then tried to parse values such as `TRANSFER` as floats. APP now rebuilds a one-row DataFrame in model feature order and restores categorical dtypes using the category lists embedded in the saved model. Unknown or missing categories fail visibly.
2. NPA scoring expected `row.columns` even though Kafka passed a Series. NPA now normalizes input into a one-row frame and checks its required feature names.
3. NPA converted each single event's category to a category code independently, which made every category code zero. The repository has no saved NPA encoder or original training script. The current replay path builds stable category maps from the full processed NPA table, rather than per-row maps. This reproduces the common pandas category-code convention, but the original training mapping cannot be independently confirmed from the files in this repo. The notes and model result make that limitation explicit.
4. Stream worker startup returned HTTP 200 even when Kafka was unreachable. Workers now retry and `/stream/status` reports their state.
5. SQLite contexts were not explicitly closed. They now close cleanly; an idempotency test exposed and verified this fix.

## Event-driven flow now in the code

The event schema is versioned and validates event UUID, timezone-aware timestamp, type, entity, source, payload, schema version, and simulated-data flag. Supported business event types are:

- `payment.initiated`, `payment.completed` → APP
- `login.attempted`, `account.security_changed` → ATO
- `loan.application_submitted`, `loan.repayment_posted` → NPA
- A payment can also run ATO when its payload includes explicit `account_activity_context`.

The orchestrator does not pick a random model and does not send payments to NPA. It returns one result per detector: applicable detectors are scored or marked `insufficient_features`/`failed`; other detectors are marked `skipped` with a reason and are not invoked. Payment events only add ATO when an account activity context is supplied. The default routing table is configurable with the `SAFARI_EVENT_ROUTING` JSON environment variable. Business events contain realistic-shaped synthetic fields, but those fields do not magically satisfy the saved models' 34/35/39 feature schemas. Such events receive `insufficient_features` with the needed fields listed; no values are invented to force a score. Replay mode attaches a real model-ready row from the project's processed files and can be scored.

Each result records event ID, detector, status, probability and class when available, risk tier, model artifact name, timestamp, latency, and explanation. Risk tiers follow the README thresholds: below 0.65 Low; 0.65–<0.80 Medium; 0.80–<0.95 High; 0.95+ Critical. A model's binary class still uses its 0.50 classification threshold. A score is a model output, not a confirmed fraud finding.

SQLite stores event history, a separate detector result for every event-detector pair, and a dead-letter table. `(event_id, detector)` is unique and duplicate event IDs are ignored. Invalid JSON/schema events go to `safari-dead-letter`; detector failures are stored with their failure reason. Kafka consumer offsets are committed after handling/persistence. Structured JSON logs include publish, processing, retry, duplicate, and dead-letter actions.

The dashboard preserves the existing look and one-off simulation. The stream selector supports synthetic business events and processed dataset replay. The table shows event type, entity, detector statuses/scores/reasons, model versions, source, timestamp, and latency. The page receives updates through the existing FastAPI WebSocket and polls the metrics endpoint for event rate and status totals.

## Run on Windows Command Prompt

From `D:\safari` in the activated `safari` environment:

```cmd
python -m pip install -r backend\requirements.txt
python -m pip install "uvicorn[standard]"
docker compose up -d
python -m uvicorn backend.app:app --reload
```

Open `frontend\index.html`. Choose **Synthetic business events** to see routing and explicit `insufficient_features` statuses, or choose **Processed dataset replay** to score existing model-ready examples. Use the button again to stop producing. For real scores, the Kafka consumer must be started first; the dashboard does this automatically.

Run the project tests in another Command Prompt window:

```cmd
python -m unittest discover -s tests -v
```

## API endpoints

- `GET /` — API health
- `POST /events` — validate and publish a business event to Kafka
- `POST /stream/consumer/start`, `POST /stream/consumer/stop`
- `POST /stream/producer/start?mode=business&events_per_second=1&detector=ALL`
- `POST /stream/producer/start?mode=replay&events_per_second=1&detector=APP` (also accepts `ATO`, `NPA`, or `ALL`)
- `POST /stream/producer/stop`
- `GET /stream/status`, `GET /stream/metrics`, `GET /stream/results`
- `WS /ws/events`

An event sent to `POST /events` has this shape:

```json
{
  "event_id": "a UUID",
  "event_type": "payment.initiated",
  "event_time": "2026-10-25T12:00:00+05:30",
  "entity_id": "SIM-ACCOUNT-123",
  "source": "synthetic_business_simulation",
  "schema_version": "1.0",
  "payload": {"amount": 125.5, "currency": "USD"},
  "simulated_data": true
}
```

Kafka defaults to `127.0.0.1:9092` (matching the Compose listener). Environment overrides: `KAFKA_BOOTSTRAP_SERVERS`, `KAFKA_TRANSACTION_TOPIC`, `KAFKA_RESULT_TOPIC`, `KAFKA_DEAD_LETTER_TOPIC`, `KAFKA_CONSUMER_GROUP`, `SAFARI_EVENT_ROUTING`, and `SAFARI_STREAM_DB`.

## Verification and remaining limitations

Verified with the saved artifacts and current Anaconda `safari` environment: all three standalone predictors score; event validation/routing covers all six business event types; replay messages survive a JSON round trip and score with APP, ATO, and NPA; a payment with complete evidence scores APP and ATO together; missing business features (including NPA categories) produce explicit statuses; event persistence is idempotent; invalid event messages are dead-lettered. Eight unit/integration tests are in `tests/test_event_pipeline.py`. Separately, an actual local Kafka replay was published, consumed, scored, saved, and delivered through the FastAPI WebSocket; the API and WebSocket run completed successfully.

The original ATO feature names and encoder are absent, so non-replay ATO events cannot be scored unless an event carries the exact ordered 34-vector and `feature_schema_id: "ato_X_test_v1"`. The APP and NPA models also need historical features not derivable from a single basic business event; no feature store exists yet. NPA's reconstructed category mapping needs confirmation against its original training process before relying on scores outside this demo. No real bank feed is connected; every generated/replayed record is labelled simulated. The Kafka, SQLite, model artifacts, and feature payload are local demo components, not production-ready services.

## Current implementation update: dataset replay and SHAP

This section supersedes earlier references in this document to synthetic-business stream mode and login/security events routing directly to ATO.

### Dataset replay stream

The stream now publishes only model-ready rows from the processed datasets. The dashboard has no synthetic-business/data-mode selector. `START EVENT STREAM` starts the Kafka consumer and a dataset replay producer.

The active event mapping is:

| Event | Model |
| --- | --- |
| `payment.initiated` | APP, when its 39 features are present |
| `payment.completed` | APP, when its 39 features are present |
| `payment.initiated` with `account_activity_context` | ATO, when its ordered 34-value vector is present |
| `payment.initiated` with both feature sets | APP and ATO, scored independently |
| `loan.application_submitted` | NPA, when its 35 features are present |
| `loan.repayment_posted` | NPA, when its 35 features are present |

APP replay is emitted as `payment.initiated`. ATO replay is also emitted as `payment.initiated`, with the exact model-ready vector under `payload.account_activity_context`; this matches the transaction-behaviour nature of the ATO inputs. NPA replay is emitted as `loan.application_submitted`.

The dashboard should be opened at `http://127.0.0.1:8000/ui/`. It receives results through the WebSocket and falls back to polling `GET /stream/results`, so a blocked WebSocket does not stop event rows from appearing.

`SIMULATE EVENT` now creates one dataset replay event and sends it through the same validation, preprocessing, prediction, and explainability orchestrator as the stream (without publishing or persisting it). The browser derives its API and WebSocket address from its current URL, so running SAFARI on `8010` uses `http://127.0.0.1:8010` rather than mistakenly calling an old service on `8000`.

### SHAP explainability

`backend/explainability.py` is the dedicated explainability service. It initializes and reuses SHAP `TreeExplainer` instances for APP and NPA at FastAPI startup.

For a successful APP prediction, the orchestrator passes the exact prepared 39-feature DataFrame to both LightGBM prediction and SHAP. The explanation records:

- status and computation latency;
- model output space (`raw_margin_log_odds`);
- SHAP base value, explained raw output, and the derived explained probability;
- all feature names, input values, and SHAP contributions;
- the five largest positive and negative contributions; and
- probability additivity error.

SHAP values are raw-margin/log-odds contributions. They are never displayed as percentages. The dashboard renders the increasing and decreasing features, feature values, contribution values, base value, explained output, probability, model version, and explanation status.

SHAP 0.51 and the saved APP LightGBM model are compatible in `tree_path_dependent` mode. The model has native categorical splits; SHAP 0.51 rejects an external background matrix for this configuration. The explainer therefore uses the tree-path distribution stored in the trained model rather than a separately supplied background DataFrame. This constraint is explicit and does not alter the model or categorical preprocessing.

NPA SHAP is supported. The supplied NPA training notebook was checked: cells 31-44 construct the feature matrix then encode every object column using `sklearn.preprocessing.LabelEncoder`; cells 70-85 construct, train, and save the exact 35-feature XGBoost artifact. `LabelEncoder` orders string labels lexicographically, matching the rebuilt category maps from `processed_npa_data_bureau.pkl`. The six NPA categorical fields have no missing values in that table. A deterministic 100-row sample from that processed table is encoded through the same 35-column preprocessing and supplied as the NPA TreeSHAP background.

ATO SHAP remains intentionally `unsupported_schema`: its 34-value artifact has no verified original feature-name or encoder artifact in the repository. Its predictions remain available, but it returns an explicit unsupported explanation status rather than fabricated feature attributions.

### Persistence and failure handling

Each detector result now stores explanation status, latency, base value, explained raw output, explained probability, and serialized feature contributions in the SQLite `detector_results` table. The database initializer migrates existing SQLite files by adding the new columns when needed.

An explanation failure does not fail the model result or Kafka event. The prediction is persisted normally with explanation status `failed` and its error message. Results where the model was skipped or lacked features are recorded as `not_run`.

### Verification

The active `safari` environment now includes `shap==0.51.0`; it is declared in `backend/requirements.txt`.

The following checks pass:

```text
16 tests passed
- APP TreeExplainer returns 39 values and five positive/five negative features.
- NPA TreeExplainer returns 35 values and five positive/five negative features using the verified encoded representation.
- APP and NPA explained probabilities match their corresponding model probabilities within the test tolerance.
- APP and NPA explanations travel through the event orchestrator.
- Simulated SHAP failures retain a successful APP prediction.
- SQLite persists explanation fields.
- Existing event validation, routing, replay, Kafka deduplication, and persistence tests pass.
```

On ten warm APP samples in the active `safari` environment, SHAP computation took 7.139 ms to 9.074 ms per event (7.640 ms mean). The maximum observed explained-probability additivity error was `3.62e-17`.

On ten warm NPA samples, TreeSHAP computation took 5.913 ms to 6.837 ms per event (6.188 ms mean). The maximum observed explained-probability additivity error was `2.31e-7`, within the `1e-6` test tolerance.

Run them with:

```cmd
C:\Users\diyak\anaconda3\envs\safari\python.exe -m unittest tests.test_explainability tests.test_event_pipeline -v
```
