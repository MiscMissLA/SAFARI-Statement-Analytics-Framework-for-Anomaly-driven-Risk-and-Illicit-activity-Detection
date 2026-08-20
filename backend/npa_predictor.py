import joblib
import pandas as pd
from pathlib import Path


# ============================================================
# NPA PREDICTOR
# ============================================================
# Randomly selects one real customer/application row from
# the NPA dataset, prepares the 35 model features, runs the
# trained XGBoost model, and returns the NPA risk result.
# ============================================================


# ============================================================
# PROJECT PATHS
# ============================================================

BASE_DIR = Path(__file__).resolve().parent.parent

DATA_PATH = (
    BASE_DIR
    / "data"
    / "processed"
    / "processed_npa_data_bureau.pkl"
)

MODEL_PATH = (
    BASE_DIR
    / "models"
    / "artifacts"
    / "safari_npa_xgboost_35_features.pkl"
)


# ============================================================
# LOAD DATASET + MODEL ONCE
# ============================================================

print("Loading NPA dataset...")
df = pd.read_pickle(DATA_PATH)

print("Loading NPA model...")
model = joblib.load(MODEL_PATH)

NPA_FEATURES = list(model.feature_names_in_)

print(f"NPA dataset loaded: {df.shape}")
print(f"NPA model loaded: {len(NPA_FEATURES)} features")


# ============================================================
# NPA SIMULATION FUNCTION
# ============================================================

def simulate_npa():

    # --------------------------------------------------------
    # 1. Select a random real row
    # --------------------------------------------------------

    row = df.sample(n=1).copy()

    # --------------------------------------------------------
    # 2. Check required features
    # --------------------------------------------------------

    missing = [
        feature
        for feature in NPA_FEATURES
        if feature not in row.columns
    ]

    if missing:
        raise ValueError(
            f"Missing NPA features: {missing}"
        )

    # --------------------------------------------------------
    # 3. Select exact 35 features
    # --------------------------------------------------------

    X = row[NPA_FEATURES].copy()

    # --------------------------------------------------------
    # 4. Encode categorical features
    # --------------------------------------------------------

    categorical_features = X.select_dtypes(
        include=["object", "category"]
    ).columns.tolist()

    for col in categorical_features:
        X[col] = (
            X[col]
            .astype("category")
            .cat.codes
        )

    # --------------------------------------------------------
    # 5. Predict NPA probability
    # --------------------------------------------------------

    probability = float(
        model.predict_proba(X)[0][1]
    )

    # --------------------------------------------------------
    # 6. Apply threshold
    # --------------------------------------------------------

    threshold = 0.50

    prediction = int(
        probability >= threshold
    )

    # --------------------------------------------------------
    # 7. Risk level
    # --------------------------------------------------------

    risk_level = (
        "HIGH"
        if prediction == 1
        else "LOW"
    )

    # --------------------------------------------------------
    # 8. Return structured result
    # --------------------------------------------------------

    return {
        "model": "NPA",
        "probability": round(probability, 4),
        "threshold": threshold,
        "prediction": prediction,
        "risk_level": risk_level
    }


# ============================================================
# DIRECT TEST
# ============================================================

if __name__ == "__main__":

    result = simulate_npa()

    print("\n" + "=" * 60)
    print("NPA SIMULATION RESULT")
    print("=" * 60)

    print("Probability :", result["probability"])
    print("Threshold   :", result["threshold"])
    print("Prediction  :", result["prediction"])
    print("Risk Level  :", result["risk_level"])