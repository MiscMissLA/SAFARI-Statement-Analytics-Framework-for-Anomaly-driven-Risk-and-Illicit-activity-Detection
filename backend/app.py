from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from backend.npa_predictor import simulate_npa
from backend.app_predictor import simulate_app
# ============================================================
# SAFARI BACKEND
# ============================================================

app = FastAPI(
    title="SAFARI",
    description="Fraud Risk Detection Backend",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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
# ============================================================
# APP SIMULATION
# ==============================


@app.get("/simulate/app")
def simulate_app_endpoint():

    return simulate_app()

@app.get("/simulate/ato")
def simulate_ato_endpoint():
    return simulate_ato()

from backend.simulation_router import simulate_event


@app.get("/simulate")
def simulate_event_endpoint():
    return simulate_event()