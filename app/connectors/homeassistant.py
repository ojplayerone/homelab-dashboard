"""Home Assistant (long-lived token of a dedicated non-admin user)."""
from __future__ import annotations

import asyncio

from .base import client, get_json, require

AUTO_DOMAINS = ("alarm_control_panel", "person")
AUTO_DEVICE_CLASSES = {"door", "window", "opening", "garage_door", "motion"}


def _slim(s: dict) -> dict:
    a = s.get("attributes", {})
    return {
        "entity_id": s.get("entity_id"), "state": s.get("state"),
        "name": a.get("friendly_name") or s.get("entity_id"),
        "device_class": a.get("device_class"), "unit": a.get("unit_of_measurement"),
        "picture": None,  # pictures are not proxied (keeps the CSP strict)
        "changed": s.get("last_changed"),
    }


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "token")
    headers = {"Authorization": f"Bearer {cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        conf, states = await asyncio.gather(get_json(c, "/api/config"), get_json(c, "/api/states"))

    wanted = cfg.get("entities") or []
    if wanted:
        by_id = {s["entity_id"]: s for s in states}
        entities = [_slim(by_id[e]) for e in wanted if e in by_id]
    else:
        entities = [
            _slim(s) for s in states
            if s["entity_id"].split(".")[0] in AUTO_DOMAINS
            or (s["entity_id"].startswith("binary_sensor.")
                and s.get("attributes", {}).get("device_class") in AUTO_DEVICE_CLASSES)
        ]
    ignore_prefixes = tuple(cfg.get("ignore_unavailable", []))
    unavailable = [
        s["entity_id"] for s in states
        if s.get("state") in ("unavailable", "unknown") and not s["entity_id"].startswith(ignore_prefixes or ("\0",))
    ]
    domains: dict[str, int] = {}
    for s in states:
        d = s["entity_id"].split(".")[0]
        domains[d] = domains.get(d, 0) + 1
    updates = [
        {"entity_id": s["entity_id"], "title": s.get("attributes", {}).get("title")
         or s.get("attributes", {}).get("friendly_name") or s["entity_id"],
         "installed": s.get("attributes", {}).get("installed_version"),
         "latest": s.get("attributes", {}).get("latest_version"),
         "in_progress": bool(s.get("attributes", {}).get("in_progress"))}
        for s in states if s["entity_id"].startswith("update.") and s.get("state") == "on"
    ]
    lights_on = sum(1 for s in states if s["entity_id"].startswith("light.") and s.get("state") == "on")
    return {
        "version": conf.get("version"), "location": conf.get("location_name"),
        "entities": entities, "entity_count": len(states),
        "unavailable": unavailable[:50], "unavailable_count": len(unavailable),
        "lights_on": lights_on, "updates": updates, "domains": dict(sorted(domains.items(), key=lambda x: -x[1])[:8]),
    }
