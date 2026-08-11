SAFARI

Statement Analytics Framework for Anomaly-driven Risk and Illicit-activity Detection

SAFARI is a privacy-preserving, AI-driven financial transaction analytics framework designed for banking environments. It analyzes structured digital transaction ledgers to identify anomalous behaviour, fraud risk, illicit transaction networks, and emerging credit-risk indicators while supporting explainable, human-supervised investigation.

The system is designed as a local, on-premises analytical layer. It does not depend on external cloud AI services or external LLM APIs, and raw banking transaction data remains within the controlled deployment environment.


1. Project Objectives

SAFARI is designed to:

1. Detect and assess banking fraud risks across multiple fraud and risk typologies.
2. Identify anomalous transaction and behavioural patterns and generate risk scores.
3. Support timely fraud investigation and decision-making through actionable alerts.
4. Enable privacy-preserving collaborative model improvement through Federated Learning without exchanging raw customer data.
5. Provide transparent and explainable fraud predictions using Explainable AI.
6. Incorporate analyst feedback into continuous model improvement.
7. Analyze transaction relationships and fund-routing structures that may indicate coordinated illicit activity.
8. Support both historical transaction analysis and real-time transaction processing.

The framework is intended as an intelligent decision-support system rather than a replacement for human investigators. Fraud alerts are presented to authorized personnel for investigation and decision-making.


2. Scope

SAFARI accepts structured digital transaction records as its primary analytical input.

Supported ingestion formats include:

1. CSV transaction ledgers.
2. Excel transaction ledgers.
3. Structured transaction records received through real-time event streams.

PDF ingestion and OCR-based document processing are outside the core functional scope of the prototype. The project deliberately focuses on structured digital transaction data so that the fraud analytics pipeline operates on validated and machine-readable financial records.


3. Target Fraud and Risk Typologies

SAFARI focuses on five primary fraud and risk categories:

1. Account Takeover (ATO)

Detects abnormal account behaviour associated with unauthorized account access, rapid credential-related changes, unusual transaction velocity, and fund-draining activity.

2. Authorised Push Payment (APP) Fraud

Detects cases where a legitimate account holder is manipulated or deceived into authorizing a payment to a fraudulent beneficiary.

3. Social Engineering Fraud

Detects behavioural deviations associated with externally manipulated transactions, including unusual transaction pacing, newly added beneficiaries, and deviations from established account behaviour.

4. Money Mule Network Detection

Detects distributed mule-account structures, layering patterns, intermediary accounts, centralized cash-out nodes, and multi-hop transaction relationships.

5. Non-Performing Asset (NPA) and Credit Fraud Risk

Detects early transactional indicators associated with credit-facility misuse, loan-fund diversion, artificial turnover, circular fund movement, and other behavioural indicators of emerging credit risk.

These typologies are derived from the project's field research and are selected because their behavioural, temporal, transactional, and relational characteristics can be analyzed directly from structured transaction records.


4. Architectural Principles

SAFARI follows the following core principles:

1. Local and on-premises execution.
2. No dependency on external cloud AI APIs.
3. No dependency on external LLM APIs.
4. Structured transaction-ledger ingestion.
5. Separation of raw, processed, feature, model, and application data.
6. Privacy-preserving machine learning.
7. Human-in-the-loop investigation.
8. Explainable risk assessment.
9. Role-based access to investigation and administration functions.
10. Auditability of fraud-analysis decisions and configuration changes.
11. Modular fraud-detection pipelines sharing a common feature repository.
12. Support for both batch and streaming transaction analysis.


5. System Architecture

SAFARI is organized into the following major logical layers:

1. Banking Infrastructure Layer

Provides structured transaction, account, payment, and credit-related information to SAFARI. In a real deployment, this may include core banking systems, transaction databases, UPI or digital-payment systems, batch statement exports, and real-time transaction event streams.

2. Data Ingestion and Processing Layer

Validates, normalizes, cleans, and transforms incoming transaction data. CSV and Excel records are processed using Python-based data-processing components. Duplicate records, missing values, inconsistent timestamps, schema variations, and invalid data types are handled before downstream analysis.

3. Feature Store Layer

Maintains fraud-relevant temporal, velocity, magnitude, spatial, behavioural, and network features. PostgreSQL provides persistent storage while Redis provides low-latency retrieval for features required during fraud scoring.

4. Fraud Detection Layer

Runs the five specialized fraud and risk detection modules. Their outputs are consolidated into a unified fraud assessment and composite risk score.

5. Explainability and Monitoring Layer

Generates explanations for model predictions and exposes fraud alerts, risk scores, supporting evidence, historical transaction information, and network-level evidence to authorized users.

6. Human Review Layer

Routes suspicious activity to fraud analysts for investigation. Analysts can review alerts, examine supporting evidence, record investigation outcomes, and provide feedback for future model improvement.

7. Federated Learning Layer

Allows participating institutions or branches to collaboratively improve models by exchanging model updates rather than raw customer transaction data.


6. Data Processing Pipeline

The intended analytical flow is:

Structured Transaction Ledger
            |
            v
Data Ingestion
            |
            v
Schema Validation
            |
            v
Data Cleaning and Normalization
            |
            v
Feature Engineering
            |
            v
PostgreSQL + Redis Feature Store
            |
            v
Fraud Detection Modules
            |
            v
Risk Aggregation
            |
            v
Explainability
            |
            v
Fraud Alert
            |
            v
Human Investigation
            |
            v
Analyst Feedback
            |
            v
Model Improvement


7. Core Technology Stack

Backend

1. Python
2. FastAPI

Frontend

1. Streamlit

Data Engineering

1. Pandas
2. OpenPyXL
3. xlrd
4. NumPy

Streaming and Infrastructure

1. Apache Kafka
2. Redis
3. PostgreSQL

Machine Learning and AI

1. XGBoost
2. Graph Neural Networks
3. GraphSAGE
4. PyTorch

Federated Learning and Privacy

1. Flower
2. Opacus
3. Differential Privacy

Explainable AI

1. SHAP

Development and Version Control

1. Git
2. GitHub
3. Docker
4. Python virtual environments

All core services are intended to operate locally within the controlled deployment environment.


8. Detection Architecture

The five detection modules are intentionally separated according to the characteristics of the threats they analyze.

8.1 Account Takeover

Focuses on abnormal account access and rapid post-compromise transaction behaviour.

Important signals include:

1. Unusual transaction velocity.
2. Unusual transaction timing.
3. Abnormal session or device behaviour.
4. Geographic or network-location inconsistencies.
5. Rapid balance liquidation.

8.2 Authorised Push Payment

Focuses on the destination and legitimacy of transactions that were voluntarily authorized by the account holder.

The analysis emphasizes:

1. Beneficiary relationships.
2. Transaction context.
3. Transaction magnitude.
4. Account history.
5. Destination-account characteristics.

8.3 Social Engineering

Focuses on behavioural sequence and deviations from established account usage patterns.

The analysis emphasizes:

1. Transaction pacing.
2. Beneficiary creation.
3. Temporal behaviour.
4. Historical account baselines.
5. Sudden changes in normal transaction behaviour.

8.4 Money Mule Networks

Focuses on relationships between accounts rather than isolated transactions.

Graph-based analysis is used to examine:

1. Account connectivity.
2. Transaction paths.
3. Multi-hop relationships.
4. Layering structures.
5. Centralized cash-out nodes.
6. Root-source relationships.

8.5 NPA and Credit Fraud

Focuses on transactional indicators associated with credit-risk deterioration.

The analysis includes:

1. Credit-facility transaction behaviour.
2. Loan-fund diversion.
3. Unusual beneficiary relationships.
4. Artificial turnover.
5. Circular transaction patterns.
6. Borrower behavioural baselines.


9. Risk Assessment

Outputs from the individual detection modules are consolidated into a unified fraud assessment.

The system produces:

1. Module-level anomaly indicators.
2. Fraud probabilities.
3. Composite risk scores.
4. Detected account relationships.
5. Supporting evidence.
6. Explainability information.
7. Fraud alerts.

Risk severity is represented using the following configurable thresholds:

Low: below 0.65
Medium: 0.65 to below 0.80
High: 0.80 to below 0.95
Critical: 0.95 and above

Risk thresholds are configuration parameters and must not be hard-coded into individual detection modules.

SAFARI is designed primarily as a decision-support system. High-risk activity is routed to authorized human investigators rather than being automatically blocked by default.


10. Explainable AI

SAFARI uses SHAP-based Explainable AI to identify the features contributing to model predictions.

For a fraud alert, the system is intended to provide interpretable evidence such as:

1. Features increasing the risk score.
2. Features decreasing the risk score.
3. Behavioural deviations.
4. Transaction-level supporting factors.
5. Historical context.
6. Relevant network relationships.

The explanation is associated with the corresponding fraud alert and can be used during investigation and auditing.


11. Human-in-the-Loop Investigation

SAFARI does not treat model output as an unquestionable final decision.

Authorized fraud analysts can:

1. View fraud alerts.
2. Investigate suspicious transactions.
3. Review supporting evidence.
4. Examine historical transaction information.
5. Examine network relationships.
6. Review model explanations.
7. Record investigation outcomes.
8. Flag transactions for additional review.
9. Apply authorized manual overrides.
10. Provide feedback for future model improvement.


12. Federated Learning

SAFARI is designed to support collaborative model improvement across participating banks or branches without transferring raw customer transaction data.

The intended workflow is:

Bank or Branch A
       |
Local Training
       |
Model Update
       |
       +--------------------+
                            |
                            v
                   Federated Aggregation
                            |
                            v
                       Global Model
                            |
              +-------------+-------------+
              |                           |
              v                           v
       Bank or Branch A            Bank or Branch B

Flower provides the federated-learning framework, while privacy-preserving techniques are incorporated into the training workflow.


13. User Roles

The system supports role separation for operational use.

13.1 Fraud Analyst

Investigates fraud alerts and suspicious transaction activity.

13.2 Branch Manager

Reviews escalated cases, operational reports, and branch-level fraud-risk indicators.

13.3 Compliance Auditor

Reviews audit records and compliance-related information.

13.4 System Administrator

Manages system configuration, ingestion services, and authorized risk-threshold configuration.

13.5 Data Engineer

Supervises transaction ingestion and processing pipelines.


14. Repository Structure

SAFARI-Statement-Analytics-Framework-for-Anomaly-driven-Risk-and-Illicit-activity-Detection/
|
+-- backend/
|   +-- app/
|
+-- frontend/
|
+-- data/
|   +-- raw/
|   +-- interim/
|   +-- processed/
|   +-- synthetic/
|
+-- models/
|   +-- registry/
|   +-- checkpoints/
|   +-- artifacts/
|
+-- feature_store/
|
+-- kafka/
|
+-- database/
|
+-- federated/
|
+-- tests/
|
+-- scripts/
|
+-- docs/
|
+-- .env.example
+-- .gitignore
+-- README.md
+-- pyproject.toml


15. Development Phases

The implementation follows seven primary engineering phases:

Phase 1 — Data Engineering

Transaction ingestion, schema validation, data cleansing, normalization, synthetic-data preparation, and structured-ledger processing.

Phase 2 — Feature Store

Development of temporal, velocity, magnitude, spatial, behavioural, and network features with PostgreSQL persistence and Redis low-latency retrieval.

Phase 3 — Detection Modules

Implementation of the five specialized detection engines:

1. Account Takeover.
2. Authorised Push Payment.
3. Social Engineering.
4. Money Mule Networks.
5. NPA and Credit Fraud.

Phase 4 — Explainable AI

Risk aggregation, SHAP explanations, alert evidence, and interpretable model outputs.

Phase 5 — Dashboards

Development of role-specific interfaces for fraud investigation, branch-level monitoring, compliance review, and system administration.

Phase 6 — Federated Learning

Integration of Flower-based collaborative training and privacy-preserving model updates.

Phase 7 — Integration and Validation

Integration of FastAPI, Streamlit, Kafka, Redis, PostgreSQL, detection modules, explainability, federated learning, testing, security validation, and deployment preparation.


16. Security and Data Handling

SAFARI is designed for controlled financial environments.

The repository must never contain:

1. Real customer transaction records.
2. Personally identifiable banking information.
3. Production credentials.
4. Private keys.
5. Production database dumps.
6. Production Kafka data.
7. Sensitive model checkpoints.
8. Confidential audit records.

Local environment variables are stored in .env, while .env.example contains only the configuration template required by the application.

Raw and generated transaction datasets remain outside version control.


17. Current Development Status

Project bootstrap initialized.

Current implementation stage:

1. GitHub repository initialized.
2. Local Git repository connected to GitHub.
3. Base project directory structure created.
4. Environment configuration boundary created.
5. Data and model artifact boundaries created.
6. Application and infrastructure directories established.

Implementation of application services and machine-learning engines will proceed incrementally with isolated validation at every stage.
