"""UniFi Protect official Integration API (same API key as the Network integration, read-only).
Field names differ a little between Protect versions, so everything is read defensively."""

from __future__ import annotations

import asyncio

from .base import ConnectorError, client, get_json, require

BASE = "/proxy/protect/integration/v1"
KINDS = {"cameras": "Camera", "sensors": "Sensor", "lights": "Light", "chimes": "Chime", "viewers": "Viewer"}


def _state(d: dict) -> str:
    st = str(d.get("state") or ("CONNECTED" if d.get("isConnected") else "UNKNOWN")).upper()
    return "online" if st in ("CONNECTED", "ONLINE") else st.lower()


def _battery(d: dict):
    b = d.get("batteryStatus") or d.get("battery") or {}
    if isinstance(b, dict):
        return b.get("percentage")
    return b if isinstance(b, (int, float)) else None


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "api_key")
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "application/json"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:

        async def lst(path: str):
            try:
                data = await get_json(c, f"{BASE}/{path}")
                return data if isinstance(data, list) else data.get("data", [])
            except ConnectorError as exc:
                if path == "cameras":
                    raise
                return exc

        info_task = get_json(c, f"{BASE}/meta/info")
        results = await asyncio.gather(info_task, *(lst(k) for k in KINDS), return_exceptions=True)

    info = results[0] if isinstance(results[0], dict) else {}
    devices, errors = [], []
    for kind, res in zip(KINDS, results[1:], strict=True):
        if isinstance(res, Exception):
            if kind == "cameras":
                raise res if isinstance(res, ConnectorError) else ConnectorError(type(res).__name__)
            errors.append(f"{kind}: {res}")
            continue
        for d in res:
            if not isinstance(d, dict):
                continue
            devices.append({
                "kind": KINDS[kind],
                "name": d.get("name") or d.get("displayName") or d.get("id"),
                "model": d.get("modelKey") or d.get("type") or d.get("marketName") or "",
                "state": _state(d),
                "battery": _battery(d),
                "open": d.get("isOpened") if kind == "sensors" else None,
                "recording": (d.get("recordingSettings") or {}).get("mode") if kind == "cameras" else None,
            })
    order = list(KINDS.values())
    devices.sort(key=lambda x: (order.index(x["kind"]), x["state"] != "online", str(x["name"])))
    return {"version": info.get("applicationVersion"), "devices": devices, "errors": errors}
