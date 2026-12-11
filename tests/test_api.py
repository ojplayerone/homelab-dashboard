"""Read-only machine API (GET /api/v1/summary): off by default, bearer token, IP allowlist, no secrets."""
from __future__ import annotations

import json

import pytest

from app import main

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture()
def client(monkeypatch):
    from fastapi.testclient import TestClient
    monkeypatch.setattr(main, "API_TOKEN", TOKEN)
    monkeypatch.setitem(main.lab, "api", {})
    with TestClient(main.app) as c:
        yield c


def test_off_without_token(monkeypatch):
    from fastapi.testclient import TestClient
    monkeypatch.setattr(main, "API_TOKEN", "")
    with TestClient(main.app) as c:
        assert c.get("/api/v1/summary", headers=AUTH).status_code == 404


def test_short_token_counts_as_off(monkeypatch):
    from fastapi.testclient import TestClient
    monkeypatch.setattr(main, "API_TOKEN", "short")
    with TestClient(main.app) as c:
        assert c.get("/api/v1/summary", headers={"Authorization": "Bearer short"}).status_code == 404


def test_wrong_or_missing_token(client):
    assert client.get("/api/v1/summary").status_code == 401
    assert client.get("/api/v1/summary", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_ip_allowlist(client, monkeypatch):
    monkeypatch.setitem(main.lab, "api", {"from": ["10.99.0.0/16"]})
    assert client.get("/api/v1/summary", headers=AUTH).status_code == 403


def test_summary_is_curated(client):
    r = client.get("/api/v1/summary", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    for key in ("site", "labsight_version", "sources", "alerts", "updates", "compute", "backups",
                "containers", "network", "websites", "disks"):
        assert key in body, key
    text = json.dumps(body)
    # No addresses, client lists, URLs of internal services or physical-security data by default.
    for banned in ('"ip"', '"mac"', "client_list", '"url"', "192.168.", "protect", "arm_status", "/snapshot/",
                   '"serial"', "/dev/"):
        assert banned not in text, banned


def test_security_data_only_when_enabled(client, monkeypatch):
    monkeypatch.setitem(main.lab, "api", {"include_security": True})
    body = client.get("/api/v1/summary", headers=AUTH).json()
    assert "protect" in body


def test_session_cookie_not_needed_and_not_enough(client):
    # The API ignores the browser session: a logged-in cookie without the bearer token is refused.
    client.post("/api/login", json={"username": "tester", "password": "test-password-123"},
                headers={"X-Requested-With": "homelab-dashboard"})
    assert client.get("/api/v1/summary").status_code == 401
