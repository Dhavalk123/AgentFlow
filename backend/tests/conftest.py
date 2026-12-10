import os
import pytest


@pytest.fixture(autouse=True)
def _isolate_offline_database_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Prevents offline tests from accidentally connecting to a configured .env database."""
    if os.getenv("RUN_POSTGRES_INTEGRATION_TESTS") != "1":
        monkeypatch.setenv("DATABASE_URL", "")
