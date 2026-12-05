"""Pulse (rcourtman/Pulse). Used for its alert list; metrics come from Proxmox directly.
Endpoints differ between Pulse versions, so failures here are reported but never fatal."""
from __future__ import annotations

from .base import ConnectorError, client, get_json, require


async def fetch(cfg: dict) -> dict:
    require(cfg, "url")
    headers = {"X-API-Token": cfg["token"]} if cfg.get("token") else {}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        health = await get_json(c, "/api/health")
        alerts_raw: object = []
        alert_error = None
        try:
            alerts_raw = await get_json(c, cfg.get("alerts_path", "/api/alerts/active"))
        except ConnectorError as exc:
            alert_error = str(exc)
    if isinstance(alerts_raw, dict):
        alerts_raw = alerts_raw.get("alerts") or alerts_raw.get("data") or []
    alerts = []
    for a in alerts_raw if isinstance(alerts_raw, list) else []:
        if not isinstance(a, dict):
            continue
        alerts.append({
            "level": str(a.get("level") or a.get("severity") or "warning").lower(),
            "resource": a.get("resourceName") or a.get("resource") or a.get("node") or "",
            "message": str(a.get("message") or a.get("type") or "alert")[:200],
        })
    return {
        "status": (health.get("status") if isinstance(health, dict) else None) or "ok",
        "version": health.get("version") if isinstance(health, dict) else None,
        "alerts": alerts, "alert_error": alert_error,
    }
