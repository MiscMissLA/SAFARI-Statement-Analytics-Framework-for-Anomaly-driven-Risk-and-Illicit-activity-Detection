# SAFARI — Implementation Overview & Quick Start Guide

This guide explains how the unified **SAFARI** real-time fraud & credit-risk platform works and how to run it locally on any Windows, macOS, or Linux machine.

---

## 1. High-Level Architecture

```
Unified Preprocessed Dataset (2,000 label-free records: 1,000 APP 39f + 1,000 NPA 35f)
        │
        ▼
Apache Kafka Broker (127.0.0.1:9092, topic: safari-business-events, 3 partitions)
        │
        ▼
Kafka Consumer (group: safari-orchestrator-v1)
        │
        ▼
Feature-Signature Matching Router (backend/orchestrator.py)
   ├── Exact 39/39 APP feature match ──▶ APP_FL_HYBRID_R5_v1 (10 trees, th=0.997426) + TreeSHAP
   ├── Exact 35/35 NPA feature match ──▶ NPA_REF_LGBM_50_R5 (50 trees, th=0.744205) + TreeSHAP
   └── Missing/mismatched features   ──▶ Neither model runs (marked skipped / insufficient_features)
        │
        ▼
SQLite WAL Store (data/safari_stream.db: stream_sessions + events) & Kafka topic safari-results
        │
        ▼
FastAPI Backend (http://127.0.0.1:8010) ──▶ Vanilla JS + SVG Dashboard (/ui/)
```

---

## 2. Core Components Built

### A. Unified Preprocessed Streaming Dataset (Label-Free)
- **File**: `data/streaming/unified_app_npa_stream_dataset.jsonl` (manifest: `data/streaming/unified_stream_manifest.json`)
- **Builder**: `scripts/build_unified_stream_dataset.py`
- **Contents**: **2,000** interleaved preprocessed records:
  - **1,000 APP payment fraud records** (`39` features, schema `app_ablated_39_v1`).
  - **1,000 NPA credit-default records** (`35` features, schema `npa_processed_35_v1`, with protected `PHASE_B_TEST` untouched).
- **Privacy & Integrity**: All ground-truth label columns are stripped (`labels_stripped: true`). Each record carries `bank_id` (`client_1`, `client_2`, or `client_3`) and `model_features`.

### B. Deployed Federated Learning (FL) Models
Both real-time predictors load the trained LightGBM FL models stored inside `models/fl/` (manifest: `models/fl/fl_models_manifest.json`):

| Domain | Deployed Model Version | Training Method | Trees | Features | Calibrated Threshold | Model Files |
|---|---|---|---:|---:|---:|---|
| **APP** (Payment Fraud) | `APP_FL_HYBRID_R5_v1` | Three-Bank FedGBDT-Hybrid (4 shared + 6 local residual trees) | 10 | 39 | `0.997426` (0.1% FPR budget) | `models/fl/app_fl_hybrid_r5_v1/` |
| **NPA** (Credit Default) | `NPA_REF_LGBM_50_R5` | Three-Bank Flower Sufficient-Statistics Newton FL (Round 5) | 50 | 35 | `0.744205` (5.0% FPR budget) | `models/fl/npa_ref_lgbm_50_r5/` |

- `backend/app_predictor.py` scores APP events using `APP_FL_HYBRID_R5_v1`.
- `backend/npa_predictor.py` maps human-readable category strings via `reference_preprocessor.json` and scores NPA events using `NPA_REF_LGBM_50_R5`.

### C. Exact Feature-Signature Matching Router
- **File**: `backend/orchestrator.py`
- Every incoming stream event is inspected against each model's exact trained feature list (`MODEL_REGISTRY`) **before** any prediction runs:
  - An APP event with all 39 APP features matches **only** `APP_FL_HYBRID_R5_v1` (`APP MATCHED (39/39) · NPA skipped (0/35)`).
  - An NPA event with all 35 NPA features matches **only** `NPA_REF_LGBM_50_R5` (`APP skipped (0/39) · NPA MATCHED (35/35)`).
  - Routing is enforced by **feature signature**, not just `event_type` — even if an event's type label is forged or a single trained feature is missing (`38/39`), the wrong model is never invoked.

### D. Native TreeSHAP Explainability
- **File**: `backend/explainability.py`
- Uses LightGBM's native `pred_contrib=True` TreeSHAP engine to return per-feature risk contributions (`top_increasing` and `top_decreasing` drivers) alongside every APP and NPA prediction.
- Includes in-memory leaf-cover rebalancing for `APP_FL_HYBRID_R5_v1` so zero-visit leaves never produce `NaN` SHAP values while keeping predictions bit-exact.

### E. Session-Aware Kafka Pipeline & SQLite WAL Store
- **File**: `backend/kafka_stream.py`
- **Kafka Topics** (`docker-compose.yml` runs Apache Kafka `3.9.1` in KRaft mode on `127.0.0.1:9092`):
  - `safari-business-events` — incoming stream events partitioned by `entity_id`.
  - `safari-results` — scored predictions + feature-routing metadata + TreeSHAP drivers.
  - `safari-dead-letter` — schema-invalid payloads.
- **Session Tracking**: Every live Kafka stream run (`source_mode="kafka_live"`) or offline batch run (`source_mode="local_fl_batch"`) creates a tracked row in SQLite's `stream_sessions` table (`data/safari_stream.db`, WAL mode).
- **Offline Fallback**: If Docker is not running, `POST /api/v1/stream/sessions/run-local-batch` lets you run local FL stream sessions through the exact same orchestrator, FL models, and SHAP pipeline without Kafka.

---

## 3. Dashboard Pages (`/ui/`)

The frontend is pure HTML/CSS/Vanilla JS + offline SVG charts (no Node build step required):

1. **Overview Command Center** (`#overview` — `frontend/overview_analytics.js`, `frontend/fl_charts.js`):
   - Session picker to inspect any previous or active stream session (plus domain filter: `ALL` / `APP` / `NPA`).
   - 5 KPI cards with sparklines (Monitored Events, Flagged Alerts, High/Critical Risk, Avg Risk Score, Avg Latency).
   - Risk Level Donut chart, Events & Alerts Timeline Area chart, FL Model & Bank breakdowns, Recent Flagged Alerts table, Risk Score Trend, Alerts per Session bar chart, and Previous Stream Sessions history table.
2. **Live Simulation** (`#live-simulation` — `frontend/script.js`):
   - Controls to start/stop the live Kafka stream (`ALL`, `APP`, or `NPA` at configurable events/sec), trigger single-event APP/NPA FL simulations, inspect feature-signature match verdicts (`39/39` vs `35/35`), and view live TreeSHAP explanations via WebSocket (`/ws/events`).
3. **Three-Bank Verification** (`#verification` — `frontend/fl_pages.js`):
   - Symmetrical APP & NPA bank-local verification views across `client_1`, `client_2`, and `client_3`, with strict public label isolation and server-authorized confusion-matrix audit reveal.
4. **Federated Learning Showcase** (`#federated-learning` — `frontend/fl_pages.js`):
   - APP FedGBDT-Hybrid (4 → 10 trees) and NPA Phase C2.3 (5 Flower rounds + Pilot-A DP runs) charts, per-bank recall/FPR comparisons, and lineage tables showing both FL models as **DEPLOYED**.
5. **Evaluation & Governance** (`#governance` — `frontend/fl_pages.js`):
   - Symmetrical 4-stage governance separation for APP & NPA, Fixed vs Validation-Calibrated threshold disclosures, and honest privacy/authorization records.

---

## 4. Key API Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /ui/` | Opens the SAFARI web dashboard |
| `GET /api/v1/stream/models` | Active FL model metadata, trained feature schemas, and unified dataset stats |
| `GET /simulate/app` & `GET /simulate/npa` | Runs a single preprocessed APP or NPA event through the feature router + FL model + SHAP |
| `POST /stream/consumer/start` & `/stop` | Starts/stops the Kafka consumer worker |
| `POST /stream/producer/start` & `/stop` | Starts/stops the Kafka producer stream (creates a new `kafka_live` session) |
| `POST /api/v1/stream/sessions/run-local-batch` | Runs an offline local FL stream session without Docker/Kafka |
| `GET /api/v1/stream/sessions` | Lists all previous stream sessions |
| `GET /api/v1/stream/sessions/{session_id}/analytics` | Returns full Overview Command Center analytics for a session |
| `GET /api/v1/recovery/fl/showcase`, `/governance`, `/verification/public` | Read-only FL, Governance, and Three-Bank Verification evidence |

---

## 5. How to Run the Dashboard

### Prerequisites
- **Git** and **Python 3.10+**
- **Docker Desktop** (open and running — required only for live Apache Kafka streaming; local batch mode and single-event simulations work without Docker)

### Windows (PowerShell)

```powershell
# 1. Clone the repository (or pull latest if already cloned)
git clone https://github.com/MiscMissLA/SAFARI-Statement-Analytics-Framework-for-Anomaly-driven-Risk-and-Illicit-activity-Detection.git
cd SAFARI-Statement-Analytics-Framework-for-Anomaly-driven-Risk-and-Illicit-activity-Detection
git checkout main
git pull origin main

# 2. Create & activate virtual environment, then install dependencies
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt

# 3. Start Apache Kafka (make sure Docker Desktop is running first)
docker compose up -d

# 4. Launch the SAFARI backend & dashboard
uvicorn backend.app:app --host 127.0.0.1 --port 8010
```

### macOS / Linux

```bash
git clone https://github.com/MiscMissLA/SAFARI-Statement-Analytics-Framework-for-Anomaly-driven-Risk-and-Illicit-activity-Detection.git
cd SAFARI-Statement-Analytics-Framework-for-Anomaly-driven-Risk-and-Illicit-activity-Detection
git checkout main && git pull origin main

python3 -m venv venv
source venv/bin/activate
pip install -r backend/requirements.txt

docker compose up -d
uvicorn backend.app:app --host 127.0.0.1 --port 8010
```

### Open the Dashboard
1. Open **`http://127.0.0.1:8010/ui/`** in your browser.
2. Go to **Live Simulation** → select `ALL`, `APP`, or `NPA` → click **Start Live Stream** (Kafka) or **Run Single APP / NPA Simulation**.
3. Go to **Overview** → select your session to view live KPIs, Risk Donut, Timeline charts, alerts, and model/bank breakdowns.
4. Explore **Three-Bank Verification**, **Federated Learning**, and **Evaluation & Governance** from the left sidebar.

### Run Automated Tests (Optional)
```powershell
python -m unittest discover -s tests -p "test_*.py" -v
```

### Stop Services When Done
- Press `Ctrl+C` in the terminal running `uvicorn`.
- Stop Kafka:
  ```powershell
  docker compose down
  ```
