"""Preview entry point — now simply re-exports the unified backend.app (zero missing pickle dependencies)."""
from backend.app import app  # noqa: F401
