"""Show which fields a source's API really returns, with private values masked, so new
dashboard details can be built on real data. Safe to paste into an issue or chat:
IPs, MACs, IDs and serials are masked; only field names, types, numbers and a few
harmless labels are shown.

    docker compose exec dashboard python -m app.cli inspect unifi
    docker compose exec dashboard python -m app.cli inspect protect
"""

from __future__ import annotations

import asyncio
import json
import re

import httpx

from .config import load_lab_config, settings

SAFE_KEYS = {
    "state", "status", "type", "kind", "model", "modelKey", "marketName", "name", "displayName", "mode",
    "mountType", "unit", "version", "firmwareVersion", "applicationVersion", "access", "role", "frequencyGHz",
    "standard", "connector", "speedMbps", "maxSpeedMbps", "poe", "featureFlags", "videoMode", "hdrType",
    "recordingMode", "ledMode", "lightMode", "status_code", "features", "capabilities", "purpose",
}
SENSITIVE = re.compile(
    r"(mac|ipaddr|^ip$|ipv[46]|serial|token|apikey|api_key|secret|password|host"
    r"|^id$|Id$|_id$|uuid|address|email|url|wan)"
)


def _shape(value, key: str = "", depth: int = 0):
    if depth > 6:
        return "…"
    if isinstance(value, dict):
        return {k: _shape(v, k, depth + 1) for k, v in value.items()}
    if isinstance(value, list):
        if not value:
            return []
        # merge the keys of up to 20 items so optional fields show up too
        if all(isinstance(v, dict) for v in value[:20]):
            merged: dict = {}
            for item in value[:20]:
                for k, v in item.items():
                    merged.setdefault(k, v)
            return [_shape(merged, key, depth + 1), f"… {len(value)} items"]
        return [_shape(value[0], key, depth + 1), f"… {len(value)} items"]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        return "<number>" if SENSITIVE.search(key) else value
    if isinstance(value, str):
        if key in SAFE_KEYS and not SENSITIVE.search(key):
            return value[:60]
        return f"<text {len(value)}>"
    return f"<{type(value).__name__}>"


async def _get(c: httpx.AsyncClient, path: str, **params):
    try:
        r = await c.get(path, params=params or None)
    except httpx.HTTPError as exc:
        return {"status_code": type(exc).__name__}, None
    try:
        body = r.json()
    except ValueError:
        body = None
    return {"status_code": r.status_code}, body


async def _unifi(cfg: dict) -> dict:
    base = "/proxy/network/integration/v1"
    out: dict = {}
    async with httpx.AsyncClient(base_url=cfg["url"].rstrip("/"), verify=cfg.get("verify_tls", True), timeout=10,
                                 headers={"X-API-KEY": cfg["api_key"], "Accept": "application/json"}) as c:
        for name, path in (("info", f"{base}/info"), ("sites", f"{base}/sites")):
            meta, body = await _get(c, path)
            out[name] = {**meta, "shape": _shape(body)}
        _, sites = await _get(c, f"{base}/sites")
        site_list = (sites or {}).get("data", [])
        if not site_list:
            return out
        sid = site_list[0]["id"]
        meta, devices = await _get(c, f"{base}/sites/{sid}/devices", limit=200)
        out["devices"] = {**meta, "shape": _shape(devices)}
        dev_list = (devices or {}).get("data", [])
        if dev_list:
            # one switch, one AP and the gateway if present: details + live statistics
            picks = {}
            for d in dev_list:
                feats = d.get("features") or []
                kind = "accessPoint" if "accessPoint" in feats else "switching" if "switching" in feats else "other"
                picks.setdefault(kind, d)
            for kind, d in picks.items():
                m1, detail = await _get(c, f"{base}/sites/{sid}/devices/{d['id']}")
                m2, stats = await _get(c, f"{base}/sites/{sid}/devices/{d['id']}/statistics/latest")
                out[f"device_detail[{kind}]"] = {**m1, "shape": _shape(detail)}
                out[f"device_stats[{kind}]"] = {**m2, "shape": _shape(stats)}
        meta, clients = await _get(c, f"{base}/sites/{sid}/clients", limit=200)
        out["clients"] = {**meta, "shape": _shape(clients)}
        for extra in ("networks", "wifi/broadcasts", "vouchers"):
            meta, body = await _get(c, f"{base}/sites/{sid}/{extra}", limit=50)
            out[extra] = {**meta, "shape": _shape(body)}
    return out


async def _protect(cfg: dict) -> dict:
    base = "/proxy/protect/integration/v1"
    out: dict = {}
    async with httpx.AsyncClient(base_url=cfg["url"].rstrip("/"), verify=cfg.get("verify_tls", True), timeout=10,
                                 headers={"X-API-KEY": cfg["api_key"], "Accept": "application/json"}) as c:
        for name in ("meta/info", "nvrs", "cameras", "sensors", "lights", "chimes", "viewers", "liveviews",
                     "sirens", "superlinks", "keyfobs", "fobs", "doorlocks", "bridges"):
            meta, body = await _get(c, f"{base}/{name}")
            out[name] = {**meta, "shape": _shape(body)} if meta["status_code"] == 200 else meta
    return out


def run(source: str) -> None:
    lab = load_lab_config(settings.config_path)
    if source == "unifi":
        cfg = lab.get("unifi")
        fn = _unifi
    elif source == "protect":
        own = lab.get("protect") if isinstance(lab.get("protect"), dict) else {}
        cfg = {**(lab.get("unifi") or {}), **own} if "protect" in lab else None
        fn = _protect
    else:
        raise SystemExit("usage: python -m app.cli inspect [unifi | protect]")
    if not cfg or not cfg.get("url") or not cfg.get("api_key"):
        raise SystemExit(f"{source} is not configured in {settings.config_path}")
    print(json.dumps(asyncio.run(fn(cfg)), indent=1, ensure_ascii=False))
