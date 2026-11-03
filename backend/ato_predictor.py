import numpy as np
import xgboost as xgb
from pathlib import Path


# ============================================================
# ATO FRAUD PREDICTOR
# ============================================================
# This module:
#
# 1. Loads the model-ready ATO test dataset
# 2. Loads the trained ATO XGBoost model
# 3. Selects one random test transaction
# 4. Sends the 34 model-ready features to XGBoost
# 5. Generates fraud probability
# 6. Applies a 0.50 threshold
# 7. Returns the ATO risk result
#
# X_test.npy is already preprocessed and model-ready,
# so no additional feature engineering or encoding is done here.
# ============================================================


# ============================================================
# PATHS
# ============================================================

BASE_DIR = Path(__file__).resolve().parent.parent

DATA_PATH = (
    BASE_DIR
    / "data"
    / "processed"
    / "X_test.npy"
)

MODEL_PATH = (
    BASE_DIR
    / "models"
    / "artifacts"
    / "xgboost_improved_fraud_model.json"
)


# ============================================================
# LOAD DATASET
# ============================================================

print("Loading ATO test dataset...")

X_test = np.load(DATA_PATH)

print("Dataset shape:", X_test.shape)


# ============================================================
# LOAD MODEL
# ============================================================

print("Loading ATO model...")

model = xgb.XGBClassifier()

model.load_model(MODEL_PATH)

print("Model loaded successfully!")


# ============================================================
# VERIFY FEATURE COUNT
# ============================================================

model_feature_count = model.get_booster().num_features()

print("Model features:", model_feature_count)
print("Dataset features:", X_test.shape[1])

if X_test.shape[1] != model_feature_count:

    raise ValueError(
        f"Feature mismatch! "
        f"Model expects {model_feature_count} features, "
        f"but X_test contains {X_test.shape[1]}."
    )

print("Feature count verified!")


# ============================================================
# ATO SIMULATION
# ============================================================

def score_ato_row(row):

    # --------------------------------------------------------
    # Select one random real test transaction
    # --------------------------------------------------------

    row = np.asarray(row)

    print("\nRandom ATO transaction selected!")
    print("Model-ready ATO row received for scoring")


    # --------------------------------------------------------
    # Prepare model input
    # --------------------------------------------------------

    X = row.reshape(1, -1)

    print("Model input shape:", X.shape)


    # --------------------------------------------------------
    # Prediction probability
    # --------------------------------------------------------

    probability = float(
        model.predict_proba(X)[0][1]
    )


    # --------------------------------------------------------
    # Risk threshold
    # --------------------------------------------------------

    threshold = 0.50

    prediction = int(
        probability >= threshold
    )


    # --------------------------------------------------------
    # Risk level
    # --------------------------------------------------------

    if prediction == 1:
        risk_level = "HIGH"
    else:
        risk_level = "LOW"


    # --------------------------------------------------------
    # Return result
    # --------------------------------------------------------

    return {
        "model": "ATO",
        "probability": round(probability, 4),
        "threshold": threshold,
        "prediction": prediction,
        "risk_level": risk_level
    }


def simulate_ato():
    return score_ato_row(X_test[np.random.randint(0, X_test.shape[0])])


# ============================================================
# DIRECT TEST
# ============================================================

if __name__ == "__main__":

    result = simulate_ato()

    print("\n" + "=" * 60)
    print("ATO FRAUD SIMULATION RESULT")
    print("=" * 60)

    print("Probability :", result["probability"])
    print("Threshold   :", result["threshold"])
    print("Prediction  :", result["prediction"])
    print("Risk Level  :", result["risk_level"])

    print("=" * 60)
