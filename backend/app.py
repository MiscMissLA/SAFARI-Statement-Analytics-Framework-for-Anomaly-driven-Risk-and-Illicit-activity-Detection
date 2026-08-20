from fastapi import FastAPI
from backend.npa_predictor import simulate_npa

# ============================================================
# SAFARI BACKEND
# ============================================================

app = FastAPI(
    title="SAFARI",
    description="Fraud Risk Detection Backend",
    version="1.0.0"
)


# ============================================================
# HOME
# ============================================================

@app.get("/")
def home():

    return {
        "system": "SAFARI",
        "status": "running"
    }


# ============================================================
# NPA SIMULATION
# ============================================================

@app.get("/simulate/npa")
def simulate_npa_endpoint():

    return simulate_npa()