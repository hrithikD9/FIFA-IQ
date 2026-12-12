"""Startup warns when the backend is run with more than one worker (P2)."""

import logging

import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.mark.parametrize(
    "argv, env, expected",
    [
        (["uvicorn", "app.main:app"], {}, 1),
        (["uvicorn", "app.main:app", "--workers", "4"], {}, 4),
        (["uvicorn", "app.main:app", "--workers=2"], {}, 2),
        (["gunicorn", "-w", "3", "app.main:app"], {}, 3),
        (["uvicorn", "app.main:app"], {"WEB_CONCURRENCY": "2"}, 2),
        (["uvicorn", "app.main:app", "--workers", "1"], {"WEB_CONCURRENCY": "4"}, 1),
        (["uvicorn", "app.main:app"], {"WEB_CONCURRENCY": "auto"}, 1),
    ],
)
def test_worker_count(argv, env, expected):
    assert main.worker_count(argv, env) == expected


def test_startup_warns_only_for_several_workers(monkeypatch, caplog):
    monkeypatch.setattr(main.sys, "argv", ["uvicorn", "app.main:app"])
    monkeypatch.setenv("WEB_CONCURRENCY", "3")
    with caplog.at_level(logging.WARNING, logger="app.main"), TestClient(main.app):
        pass
    assert "single worker" in caplog.text

    caplog.clear()
    monkeypatch.delenv("WEB_CONCURRENCY")
    with caplog.at_level(logging.WARNING, logger="app.main"), TestClient(main.app):
        pass
    assert "single worker" not in caplog.text
