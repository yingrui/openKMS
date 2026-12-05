"""Pytest configuration and fixtures."""
import os

import pytest
from fastapi.testclient import TestClient

# Tests must be hermetic: never read the developer's backend/.env. Set the path before
# app.config is imported (conftest loads first); a nonexistent file is silently skipped by
# both load_dotenv and pydantic-settings, leaving every setting at its code default.
# Explicitly exported OPENKMS_* vars in the real environment still win — that is deliberate.
os.environ.setdefault("OPENKMS_ENV_FILE", os.path.join(os.path.dirname(__file__), ".env.absent-for-tests"))

# Ensure production checks don't block tests
os.environ.setdefault("OPENKMS_DEBUG", "true")
os.environ.setdefault("OPENKMS_SECRET_KEY", "test-secret-key-for-pytest")


@pytest.fixture(scope="session")
def client():
    """One TestClient for the session — avoids a second asyncpg/SQLAlchemy loop on lifespan (smoke tests)."""
    from app.main import app

    with TestClient(app) as c:
        yield c
