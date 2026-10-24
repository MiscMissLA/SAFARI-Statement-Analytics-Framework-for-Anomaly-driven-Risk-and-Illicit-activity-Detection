import random

from backend.npa_predictor import simulate_npa
from backend.app_predictor import simulate_app
from backend.ato_predictor import simulate_ato


def simulate_event():

    # Randomly select one available fraud model
    models = [
        ("NPA", simulate_npa),
        ("APP", simulate_app),
        ("ATO", simulate_ato)
    ]

    model_name, predictor = random.choice(models)

    # Run ONLY the selected model
    result = predictor()

    # Add simulation information
    result["event_type"] = model_name

    return result