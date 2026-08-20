import joblib
from pathlib import Path


# ============================================================
# Paths
# ============================================================

BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_DIR = BASE_DIR / "models" / "artifacts"


# ============================================================
# Load trained models
# ============================================================

NPA_MODEL_PATH = MODEL_DIR / "safari_npa_xgboost_35_features.pkl"
APP_MODEL_PATH = MODEL_DIR / "model_ablated.pkl"


print("Loading NPA model...")
npa_model = joblib.load(NPA_MODEL_PATH)

print("Loading APP model...")
app_model = joblib.load(APP_MODEL_PATH)


# ============================================================
# Model information
# ============================================================

print("\nModels loaded successfully!")

print("\nNPA Model")
print("--------")
print(type(npa_model))
print("Features:", npa_model.n_features_in_)

print("\nAPP Model")
print("---------")
print(type(app_model))
print("Features:", app_model.n_features_in_)


# ============================================================
# Feature schemas
# ============================================================

NPA_FEATURES = list(npa_model.feature_names_in_)

APP_FEATURES = [
    "type",
    "amount",
    "isFlaggedFraud",
    "transaction_hour",
    "transaction_day",
    "is_weekend",
    "customer_transaction_count",
    "customer_avg_transaction",
    "customer_std_transaction",
    "customer_max_transaction",
    "customer_amount_zscore",
    "amount_vs_average_ratio",
    "days_since_first_transaction",
    "beneficiary_transaction_count",
    "beneficiary_total_received",
    "beneficiary_avg_received",
    "beneficiary_unique_senders",
    "is_new_beneficiary",
    "balance_change_ratio",
    "transfer_percentage_of_balance",
    "large_transfer_flag",
    "round_amount_flag",
    "high_risk_amount_flag",
    "transaction_velocity_1h",
    "transaction_velocity_24h",
    "customer_age",
    "account_age_days",
    "salary_band",
    "employment_status",
    "beneficiary_age_days",
    "beneficiary_risk_score",
    "cop_result",
    "cop_override",
    "call_before_transaction",
    "sms_before_transaction",
    "victim_previous_fraud_count",
    "victim_risk_score",
    "beneficiary_known",
    "first_time_payee"
]


# ============================================================
# Verify schemas
# ============================================================

print("\nFeature verification")
print("--------------------")

print("NPA features:", len(NPA_FEATURES))
print("APP features:", len(APP_FEATURES))

assert len(NPA_FEATURES) == 35, \
    f"NPA should have 35 features, found {len(NPA_FEATURES)}"

assert len(APP_FEATURES) == 39, \
    f"APP should have 39 features, found {len(APP_FEATURES)}"

print("\nNPA features:")
for i, feature in enumerate(NPA_FEATURES, 1):
    print(f"{i:02d}. {feature}")

print("\nAPP features:")
for i, feature in enumerate(APP_FEATURES, 1):
    print(f"{i:02d}. {feature}")

print("\nAll model checks passed!")