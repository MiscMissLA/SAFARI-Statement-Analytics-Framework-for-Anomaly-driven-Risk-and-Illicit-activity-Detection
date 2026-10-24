import joblib
import pandas as pd
from pathlib import Path


# ============================================================
# MULE ACCOUNT PREDICTOR
# ============================================================
# This module:
#
# 1. Loads the Mule Account dataset
# 2. Loads the trained Mule Account model
# 3. Reads the exact features expected by the model
# 4. Selects one random real row from the dataset
# 5. Sends the required features to the model
# 6. Generates a Mule Account risk probability
# 7. Applies a 0.50 risk threshold
# 8. Returns the final risk result
#
# Later, this module can be connected to the SAFARI
# Fraud Orchestrator alongside NPA, APP and ATO.
# ============================================================


# ============================================================
# PROJECT PATHS
# ============================================================

# D:\safari
BASE_DIR = Path(__file__).resolve().parent.parent

# Mule Account dataset
DATA_PATH = (
    BASE_DIR
    / "data"
    / "processed"
    / "DataSet (1).csv"
)

# Trained Mule Account model
MODEL_PATH = (
    BASE_DIR
    / "models"
    / "artifacts"
    / "capstone_safari_gb_mule_model.pkl"
)


# ============================================================
# LOAD DATASET
# ============================================================

print("Loading Mule Account dataset...")

df = pd.read_csv(DATA_PATH)


# ============================================================
# LOAD MODEL
# ============================================================

print("Loading Mule Account model...")

model = joblib.load(MODEL_PATH)


# ============================================================
# MODEL INFORMATION
# ============================================================

print("\n" + "=" * 60)
print("MULE ACCOUNT MODEL INITIALIZATION")
print("=" * 60)

print("Dataset shape :", df.shape)
print("Model type    :", type(model).__name__)


# ============================================================
# GET EXACT MODEL FEATURES
# ============================================================
# The trained model stores the exact feature names used
# during training.
#
# We use those names instead of manually assuming which
# columns should be passed to the model.
# ============================================================

if not hasattr(model, "feature_names_in_"):
    raise AttributeError(
        "Mule model does not contain feature_names_in_. "
        "Cannot automatically determine its input schema."
    )

MULE_FEATURES = list(model.feature_names_in_)

print(
    "Model features:",
    len(MULE_FEATURES)
)


# ============================================================
# DISPLAY FEATURE COUNT
# ============================================================

print("\nRequired Mule features:", len(MULE_FEATURES))


# ============================================================
# VERIFY DATASET CONTAINS ALL MODEL FEATURES
# ============================================================

missing = [
    feature
    for feature in MULE_FEATURES
    if feature not in df.columns
]

if missing:

    print("\nMissing features:")
    for feature in missing:
        print("-", feature)

    raise ValueError(
        f"\nDataset is missing {len(missing)} "
        "features required by the Mule model."
    )


print(
    "\nAll required Mule features are present!"
)


# ============================================================
# MULE SIMULATION FUNCTION
# ============================================================

def simulate_mule():

    # --------------------------------------------------------
    # 1. Select one random real row
    # --------------------------------------------------------

    row = df.sample(
        n=1
    ).copy()

    print("\nRandom Mule Account row selected!")


    # --------------------------------------------------------
    # 2. Select exact model features
    # --------------------------------------------------------

    X = row[MULE_FEATURES].copy()

    print(
        "Model input shape:",
        X.shape
    )


    # --------------------------------------------------------
    # 3. Generate prediction probability
    # --------------------------------------------------------

    probability = float(
        model.predict_proba(X)[0][1]
    )


    # --------------------------------------------------------
    # 4. Apply risk threshold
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
        "model": "MULE_ACCOUNT",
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

    result = simulate_mule()

    print("\n" + "=" * 60)
    print("MULE ACCOUNT SIMULATION RESULT")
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