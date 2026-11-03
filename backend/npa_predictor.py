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
NPA_CATEGORICAL_FEATURES = [
    name for name in NPA_FEATURES
    if pd.api.types.is_object_dtype(df[name])
    or isinstance(df[name].dtype, pd.CategoricalDtype)
]
# The training notebook (npa_dataset-2 (2).ipynb, cells 31-44 and 70-85)
# encoded every object column with sklearn LabelEncoder before fitting the
# saved 35-feature model. LabelEncoder orders string classes lexicographically;
# pandas categorical categories use that same order for these non-null fields.
# Recreate that fixed vocabulary from the exact processed source table rather
# than fitting codes separately for each event.
NPA_CATEGORY_MAPS = {
    name: {value: code for code, value in enumerate(
        df[name].astype("category").cat.categories.tolist()
    )}
    for name in NPA_CATEGORICAL_FEATURES
}

print(f"NPA dataset loaded: {df.shape}")
print(f"NPA model loaded: {len(NPA_FEATURES)} features")


# ============================================================
# NPA SIMULATION FUNCTION
# ============================================================

def prepare_npa_input(row):
    """Return the exact 35-column numeric DataFrame used by NPA inference."""

    # --------------------------------------------------------
    # 1. Select a random real row
    # --------------------------------------------------------

    if isinstance(row, pd.DataFrame):
        if len(row) != 1:
            raise ValueError("NPA scoring accepts exactly one event row")
        row = row.iloc[0]
    if not isinstance(row, pd.Series):
        row = pd.Series(row)

    # --------------------------------------------------------
    # 2. Check required features
    # --------------------------------------------------------

    missing = [
        feature
        for feature in NPA_FEATURES
            if feature not in row.index
    ]

    if missing:
        raise ValueError(
            f"Missing NPA features: {missing}"
        )

    # --------------------------------------------------------
    # 3. Select exact 35 features
    # --------------------------------------------------------

    X = pd.DataFrame([{feature: row[feature] for feature in NPA_FEATURES}],
                     columns=NPA_FEATURES)

    # --------------------------------------------------------
    # 4. Encode categorical features
    # --------------------------------------------------------

    for col, category_map in NPA_CATEGORY_MAPS.items():
        value = X.iloc[0][col]
        if pd.isna(value):
            raise ValueError(f"Missing NPA category for {col}")
        if value not in category_map:
            raise ValueError(f"Unknown NPA category for {col}: {value!r}")
        X[col] = category_map[value]

    X = X.apply(pd.to_numeric, errors="raise")

    return X


def npa_background_sample(sample_size=100, random_state=42):
    """Return a deterministic encoded background sample for TreeSHAP.

    This uses the same 35 columns and verified LabelEncoder-equivalent category
    codes as live NPA scoring. It is only for explaining the model, never for
    refitting it.
    """
    count = min(int(sample_size), len(df))
    if count < 1:
        raise ValueError("NPA dataset has no rows available for SHAP background")
    sampled = df.sample(n=count, random_state=random_state)
    prepared_rows = [prepare_npa_input(sampled.iloc[index]) for index in range(len(sampled))]
    return pd.concat(prepared_rows, ignore_index=True)[NPA_FEATURES]


def score_npa_input(X):
    """Score an already prepared NPA DataFrame without changing its schema."""
    if list(X.columns) != NPA_FEATURES:
        raise ValueError("NPA input columns do not match the saved model feature order")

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
        "probability": probability,
        "threshold": threshold,
        "prediction": prediction,
        "risk_level": risk_level
    }


def score_npa_row(row):
    return score_npa_input(prepare_npa_input(row))


def simulate_npa():
    return score_npa_row(df.sample(n=1))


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
