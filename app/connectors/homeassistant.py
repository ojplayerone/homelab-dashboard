"""Home Assistant. Push mode (recommended): HA sends its status to Labsight, which holds no HA
credential. Pull mode: Labsight reads HA's API with a non-admin long-lived token."""
from __future__ import annotations

import asyncio
import time

from .base import ConnectorError, client, get_json, require

AUTO_DOMAINS = ("alarm_control_panel", "person")
AUTO_DEVICE_CLASSES = {"door", "window", "opening", "garage_door", "motion"}
# Entities without a real state (buttons, notify services, speech engines...) report "unknown" or
# "unavailable" all the time; they are not broken, so they are never listed as unavailable.
STATELESS = ("button.", "notify.", "tts.", "stt.", "ai_task.", "scene.", "event.", "conversation.",
             "input_button.", "image.")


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
    """Pull mode: Labsight reads HA's API with a (non-admin) long-lived token."""
    require(cfg, "url", "token")
    headers = {"Authorization": f"Bearer {cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        conf, states = await asyncio.gather(get_json(c, "/api/config"), get_json(c, "/api/states"))
    return summarize(states, cfg, version=conf.get("version"), location=conf.get("location_name"))


def summarize(states: list[dict], cfg: dict, version: str | None = None, location: str | None = None,
              entity_count: int | None = None, unavailable_ids: list[str] | None = None,
              lights_on: int | None = None) -> dict:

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
    if unavailable_ids is None:
        unavailable_ids = [s["entity_id"] for s in states if s.get("state") == "unavailable"]
    unavailable = [e for e in unavailable_ids if not e.startswith(STATELESS + ignore_prefixes)]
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
    if lights_on is None:
        lights_on = sum(1 for s in states if s["entity_id"].startswith("light.") and s.get("state") == "on")
    return {
        "version": version, "location": location,
        "entities": entities, "entity_count": entity_count if entity_count is not None else len(states),
        "unavailable": unavailable[:50], "unavailable_count": len(unavailable),
        "lights_on": lights_on, "updates": updates, "domains": dict(sorted(domains.items(), key=lambda x: -x[1])[:8]),
    }


# ---------------------------------------------------------------- push mode
# Home Assistant sends a small status document to Labsight (rest_command + automation), so
# Labsight holds no Home Assistant credential at all. Only the last push is kept, in memory.
_push: dict = {"at": 0.0, "data": None}


def accept_push(payload: dict) -> None:
    def ent(e: dict) -> dict:
        return {
            "entity_id": str(e.get("entity_id", ""))[:255], "state": str(e.get("state", ""))[:255],
            "attributes": {
                "friendly_name": e.get("name"), "device_class": e.get("device_class"),
                "unit_of_measurement": e.get("unit"), "installed_version": e.get("installed_version"),
                "latest_version": e.get("latest_version"), "title": e.get("title"),
                "in_progress": bool(e.get("in_progress")),
            },
            "last_changed": e.get("last_changed"),
        }

    states = [ent(e) for e in payload.get("entities", []) if isinstance(e, dict) and "." in str(e.get("entity_id", ""))]
    _push["data"] = {
        "states": states,
        "version": payload.get("version"), "location": payload.get("location"),
        "entity_count": payload.get("entity_count"), "lights_on": payload.get("lights_on"),
        "unavailable": [str(x)[:255] for x in payload.get("unavailable", []) if isinstance(x, str)],
    }
    _push["at"] = time.time()


_STARTED = time.time()
WAITING = "waiting for the first push from Home Assistant"


async def from_push(cfg: dict) -> dict:
    stale = int(cfg.get("stale_after", 180))
    if not _push["data"]:
        waited = time.time() - _STARTED
        if waited <= stale:  # normal right after a restart: shown as info, never notified
            raise ConnectorError(WAITING)
        raise ConnectorError(f"no push from Home Assistant since Labsight started {int(waited // 60)} min ago")
    age = time.time() - _push["at"]
    if age > stale:
        raise ConnectorError(f"no push from Home Assistant for {int(age // 60)} min")
    d = _push["data"]
    return summarize(d["states"], cfg, version=d["version"], location=d["location"], entity_count=d["entity_count"],
                     unavailable_ids=d["unavailable"], lights_on=d["lights_on"])
