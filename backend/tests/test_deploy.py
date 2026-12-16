"""Deployment basics: CORS origins from the environment and a /health check that touches nothing."""

import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.mark.parametrize(
    "env, expected",
    [
        ({}, ["http://localhost:5173", "http://localhost:3000"]),
        ({"ALLOWED_ORIGINS": "https://fifa-iq.vercel.app"}, ["https://fifa-iq.vercel.app"]),
        (
            {"ALLOWED_ORIGINS": " https://fifa-iq.vercel.app , http://localhost:5173,"},
            ["https://fifa-iq.vercel.app", "http://localhost:5173"],
        ),
        ({"CORS_ORIGINS": "https://old.example"}, ["https://old.example"]),  # the older name still works
        ({"ALLOWED_ORIGINS": "https://new.example", "CORS_ORIGINS": "https://old.example"}, ["https://new.example"]),
        ({"ALLOWED_ORIGINS": " , "}, ["http://localhost:5173"]),
    ],
)
def test_cors_origins_from_env(env, expected):
    assert main._get_cors_origins(env) == expected


def test_health_answers_without_database_or_external_calls(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("/health must not call the database or an external API")

    monkeypatch.setattr(main, "get_football_service", boom)
    monkeypatch.setattr("app.database.supabase.table", boom)
    monkeypatch.setattr("httpx.AsyncClient.send", boom)
    client = TestClient(main.app)
    assert client.get("/health").json() == {"status": "ok"}
    assert client.head("/health").status_code == 200
