"""Tests use their own database, so they never touch development data."""

import os
import uuid

import psycopg
import pytest

SERVER = os.getenv("TEST_SERVER_URL", "postgresql://twiggy:twiggy@localhost:5433")
os.environ["DATABASE_URL"] = f"{SERVER}/twiggy_test"
os.environ["JWT_SECRET"] = "test-secret-that-is-long-enough-for-hs256"


@pytest.fixture(scope="session")
def client():
    with psycopg.connect(f"{SERVER}/postgres", autocommit=True) as admin:
        admin.execute("DROP DATABASE IF EXISTS twiggy_test WITH (FORCE)")
        admin.execute("CREATE DATABASE twiggy_test")

    from alembic import command
    from alembic.config import Config
    from fastapi.testclient import TestClient

    from app.db import SessionLocal
    from app.main import app
    from app.seed import seed

    command.upgrade(Config("alembic.ini"), "head")
    with SessionLocal() as db:
        seed(db)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def db(client):
    from app.db import SessionLocal

    with SessionLocal() as session:
        yield session


@pytest.fixture
def account():
    return {
        "name": "Asha",
        "email": f"{uuid.uuid4().hex}@example.com",
        "password": "correct horse",
        "diet": "veg",
        "allergens": ["peanuts"],
        "city": "Pune",
        "budget": 500,
    }


@pytest.fixture
def new_token(client):
    def make(**profile) -> dict[str, str]:
        body = {"diet": "veg", "allergens": [], "city": "Bengaluru"} | profile
        response = client.post("/api/eval/token", json=body)
        assert response.status_code == 200, response.text
        return {"Authorization": f"Bearer {response.json()['token']}"}

    return make
