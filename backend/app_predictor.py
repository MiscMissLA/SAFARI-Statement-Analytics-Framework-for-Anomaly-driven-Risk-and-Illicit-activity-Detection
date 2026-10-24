import joblib
import pandas as pd
from pathlib import Path


# ============================================================
# APP FRAUD PREDICTOR
# ============================================================
# This module:
#
# 1. Loads the APP transaction dataset
# 2. Loads the trained ablated APP LightGBM model
# 3. Reads the exact 39 features expected by the model
# 4. Selects one random real transaction
# 5. Sends the required features to the model
# 6. Generates an APP fraud probability
# 7. Applies a 0.50 threshold
# 8. Returns the APP fraud risk
#
# This will later be connected to the SAFARI
# Fraud Orchestrator alongside NPA, ATO and Mule Account.
# ============================================================


# ============================================================
# PATHS
# ============================================================

BASE_DIR = Path(__file__).resolve().parent.parent

# Small APP dataset
DATA_PATH = (
    BASE_DIR
    / "data"
    / "processed"
    / "sampled_dataset.pkl"
)

# Trained ablated APP model
MODEL_PATH = (
    BASE_DIR
    / "models"
    / "artifacts"
    / "model_ablated.pkl"
)


# ============================================================
# LOAD DATASET
# ============================================================

print("Loading APP dataset...")

df = pd.read_pickle(DATA_PATH)

print("Dataset shape:", df.shape)


# ============================================================
# LOAD MODEL
# ============================================================

print("Loading APP model...")

model = joblib.load(MODEL_PATH)

print("Model type:", type(model).__name__)


# ============================================================
# GET EXACT MODEL FEATURES
# ============================================================
# The trained LightGBM model stores the exact feature names
# used during training.
#
# We use these instead of manually selecting columns.
# ============================================================

if not hasattr(model, "feature_name_"):
    raise AttributeError(
        "APP model does not contain feature_name_. "
        "Cannot determine the model input features."
    )

APP_FEATURES = list(model.feature_name_)

print("\nRequired APP features:", len(APP_FEATURES))


# ============================================================
# VERIFY DATASET FEATURES
# ============================================================

missing = [
    feature
    for feature in APP_FEATURES
    if feature not in df.columns
]

if missing:

    print("\nMissing APP features:")

    for feature in missing:
        print("-", feature)

    raise ValueError(
        f"\nDataset is missing {len(missing)} "
        "features required by the APP model."
    )

print("All required APP features are present!")


# ============================================================
# APP SIMULATION FUNCTION
# ============================================================

def simulate_app():

    # --------------------------------------------------------
    # 1. Select one random real transaction
    # --------------------------------------------------------

    row = df.sample(
        n=1
    ).copy()

    print("\nRandom APP transaction selected!")


    # --------------------------------------------------------
    # 2. Select exact model features
    # --------------------------------------------------------

    X = row[APP_FEATURES].copy()

    print(
        "Model input shape:",
        X.shape
    )


    # --------------------------------------------------------
    # 3. Generate probability
    # --------------------------------------------------------

    probability = float(
        model.predict_proba(X)[0][1]
    )


    # --------------------------------------------------------
    # 4. Apply threshold
    # --------------------------------------------------------

    threshold = 0.50

    prediction = int(
        probability >= threshold
    )


    # --------------------------------------------------------
    # 5. Determine risk level
    # --------------------------------------------------------

    if prediction == 1:
        risk_level = "HIGH"
    else:
        risk_level = "LOW"


    # --------------------------------------------------------
    # 6. Return structured result
    # --------------------------------------------------------

    return {
        "model": "APP",
        "probability": round(
            probability,
            4
        ),
        "threshold": threshold,
        "prediction": prediction,
        "risk_level": risk_level
    }


# ============================================================
# DIRECT TEST
# ============================================================

if __name__ == "__main__":

    result = simulate_app()

    print("\n" + "=" * 60)
    print("APP FRAUD SIMULATION RESULT")
    print("=" * 60)

    print(
        "Probability :",
        result["probability"]
    )

    print(
        "Threshold   :",
        result["threshold"]
    )

    print(
        "Prediction  :",
        result["prediction"]
    )

    print(
        "Risk Level  :",
        result["risk_level"]
    )

    print("=" * 60)