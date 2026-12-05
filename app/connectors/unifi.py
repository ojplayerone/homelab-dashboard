"""UniFi Network official Integration API (Network 9+, API key from Settings > Control Plane > Integrations).
The key is read-only by design."""
from __future__ import annotations

import asyncio

from .base import client, get_json, require

BASE = "/proxy/network/integration/v1"


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "api_key")
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "application/json"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        info, sites = await asyncio.gather(get_json(c, f"{BASE}/info"), get_json(c, f"{BASE}/sites", limit=50))
        site_list = sites.get("data", [])
        wanted = cfg.get("site")
        site = next((s for s in site_list if wanted in (s.get("name"), s.get("internalReference"), s.get("id"))),
                    site_list[0] if site_list else None)
        if not site:
            return {"version": info.get("applicationVersion"), "site": None, "devices": [], "clients": 0}
        sid = site["id"]
        devices, clients = await asyncio.gather(
            get_json(c, f"{BASE}/sites/{sid}/devices", limit=200),
            get_json(c, f"{BASE}/sites/{sid}/clients", limit=200),
        )

    dev = [
        {"name": d.get("name"), "model": d.get("model"), "ip": d.get("ipAddress"),
         "mac": d.get("macAddress"), "state": d.get("state"),
         "features": d.get("features") or []}
        for d in devices.get("data", [])
    ]
    dev.sort(key=lambda d: (d["state"] != "ONLINE", d["name"] or ""))
    client_rows = clients.get("data", [])
    by_type: dict[str, int] = {}
    for cl in client_rows:
        t = (cl.get("type") or "OTHER").title()
        by_type[t] = by_type.get(t, 0) + 1
    return {
        "version": info.get("applicationVersion"), "site": site.get("name"),
        "devices": dev, "clients": clients.get("totalCount", len(client_rows)), "clients_by_type": by_type,
    }
