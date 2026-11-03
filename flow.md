# SAFARI flow

SAFARI currently runs a local, dataset-replay fraud-scoring pipeline. It does not generate random synthetic business events for the stream.

```text
Processed dataset row
        |
        v
Dataset replay event
        |
        v
Schema validation
        |
        v
Event routing
        |
        v
Model-specific feature validation
        |
        v
APP / ATO / NPA prediction
        |
        v
APP / NPA TreeSHAP explanation (ATO explicitly unsupported)
        |
        v
SQLite result history + Kafka result topic
        |
        v
Dashboard WebSocket and polling updates
```

## Business-event routing

| Business event | Model used | Required evidence |
| --- | --- | --- |
| `payment.initiated` | APP fraud | APP’s 39 model-ready payment features |
| `payment.completed` | APP fraud | APP’s 39 model-ready payment features |
| `payment.initiated` with sender, receiver, device, IP, location, and transaction-history context | ATO | ATO’s ordered 34-feature vector in `account_activity_context` |
| `payment.initiated` with both APP and ATO feature sets | APP + ATO | Both feature schemas; each model returns a separate score |
| `loan.application_submitted` | NPA / credit risk | NPA’s 35 borrower and credit-bureau features |
| `loan.repayment_posted` | NPA / credit risk | NPA’s 35 borrower and credit-bureau features |

The valid event types are therefore `payment.initiated`, `payment.completed`, `loan.application_submitted`, and `loan.repayment_posted`.

## Current replay mapping

The stream picks a row from one processed dataset every second by default.

| Dataset/model | Replayed event |
| --- | --- |
| APP LightGBM, 39 features | `payment.initiated` with `feature_schema_id: app_ablated_39_v1` and `model_features` |
| ATO XGBoost, 34 features | `payment.initiated` with `account_activity_context.feature_schema_id: ato_X_test_v1` and the ordered 34-value vector |
| NPA XGBoost, 35 features | `loan.application_submitted` with `feature_schema_id: npa_processed_35_v1` and `model_features` |

This lets the present model artifacts score rows without inventing features. Future preprocessing should convert raw historical records into these same event shapes and feature schemas.

## Decision output

Each invoked model returns a probability, binary prediction, risk tier, model version, latency, timestamp, and explanation. APP and NPA explanations contain actual feature values, raw-margin/log-odds contributions, base value, explained output, five increasing features, five decreasing features, and computation latency. ATO returns an explicit unsupported explanation status because its named feature schema is not available. Risk tiers use the shared probability bands:

| Probability | Tier |
| --- | --- |
| below 0.65 | Low |
| 0.65 to below 0.80 | Medium |
| 0.80 to below 0.95 | High |
| 0.95 or above | Critical |

The model binary class still uses its own 0.50 classification threshold. The system records a model output; it does not confirm fraud automatically.

## Stream lifecycle

1. The dashboard calls `POST /stream/consumer/start`.
2. The dashboard calls `POST /stream/producer/start?events_per_second=1&detector=ALL`.
3. The producer publishes a model-ready dataset replay event to Kafka.
4. The consumer validates, routes, scores, and saves the event.
5. It publishes the result to `safari-results` and stores it in `data/safari_stream.db`.
6. The dashboard receives updates through `WS /ws/events`. It also polls `GET /stream/results` as a fallback if the WebSocket is unavailable.
7. The dashboard polls `GET /stream/metrics` every three seconds.

Open the dashboard from the FastAPI origin at `http://127.0.0.1:8000/ui/`, rather than opening the HTML file directly.
