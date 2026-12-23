"""Pytest configuration and fixtures."""
import os
from pathlib import Path

import pytest
from dotenv import dotenv_values
from fastapi.testclient import TestClient

_BACKEND_DIR = Path(__file__).resolve().parents[1]

# Tests must be hermetic: never read the developer's backend/.env. Set the path before
# app.config is imported (conftest loads first); a nonexistent file is silently skipped by
# both load_dotenv and pydantic-settings, leaving every setting at its code default.
# Explicitly exported OPENKMS_* vars in the real environment still win — that is deliberate.
os.environ.setdefault(
    "OPENKMS_ENV_FILE", str(_BACKEND_DIR / "tests" / ".env.absent-for-tests")
)

# …except the database connection. It is per machine and the documented local setup keeps it in
# backend/.env (`cp backend/.env.example backend/.env`), so dropping the whole file would leave
# the suite connecting as the code defaults (postgres / empty password) and fail on every
# database-backed test. CI supplies the same keys in the job environment, which still wins.
_env_file = _BACKEND_DIR / ".env"
if _env_file.is_file():
    for _key, _value in dotenv_values(_env_file).items():
        if _key.startswith("OPENKMS_DATABASE_") and _value is not None:
            os.environ.setdefault(_key, _value)

# Ensure production checks don't block tests
os.environ.setdefault("OPENKMS_DEBUG", "true")
os.environ.setdefault("OPENKMS_SECRET_KEY", "test-secret-key-for-pytest")


@pytest.fixture(scope="session")
def client():
    """One TestClient for the session — avoids a second asyncpg/SQLAlchemy loop on lifespan (smoke tests)."""
    from app.main import app

    with TestClient(app) as c:
        yield c
