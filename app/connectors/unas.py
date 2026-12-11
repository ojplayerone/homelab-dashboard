"""UniFi Drive (UNAS) storage health: pool, RAID protection, cache and every drive bay.

UniFi Drive has no official API yet. This reads the same endpoint its own web UI uses
(GET /proxy/drive/api/v2/storage) with an API key created on the UNAS console
(Settings > Control Plane > Integrations). It only ever reads. If a UniFi Drive update
changes the endpoint, the source shows "can't read" instead of wrong data.
Serial numbers, WWNs and internal IDs are dropped here and never leave the connector.
"""

from __future__ import annotations

from .base import ConnectorError, client, get_json, require

PATH = "/proxy/drive/api/v2/storage"


def _int(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _disk(d: dict, cache: bool) -> dict:
    risks = d.get("riskReasons") or []
    life = d.get("lifeSpan")
    return {
        "slot": str(d.get("slotId") or "?"),
        "cache": cache,
        "type": str(d.get("type") or ("SSD" if cache else "HDD")).upper(),
        "model": str(d.get("model") or "").strip(),
        "size": _int(d.get("size")) or 0,
        "state": str(d.get("state") or "unknown").lower(),
        "temp_c": _int(d.get("temperature")),
        "power_on_hours": _int(d.get("powerOnHours")),
        "bad_sectors": _int(d.get("badSectorCount")),
        "uncorrectable": _int(d.get("uncorrectableSectorCount")),
        "smart_read_errors": _int(d.get("smartReadErrorCount")),
        "life_left_pct": _int(life) if cache or life not in (None, "") else None,
        "health_score": _int(d.get("healthScore")),
        "risks": [str(r) for r in risks] if isinstance(risks, list) else [str(risks)] if risks else [],
        "hot_spare": bool(d.get("isGlobalHotSpare") or d.get("isLocalHotSpare")),
    }


def parse(raw: dict) -> dict:
    """Shape /proxy/drive/api/v2/storage into pools + disks (no serials or IDs)."""
    if not isinstance(raw, dict) or "disks" not in raw:
        raise ConnectorError("unexpected answer from UniFi Drive (has the storage API changed?)")
    pools = []
    for p in raw.get("pools") or []:
        groups = [g for g in p.get("raidGroups") or [] if not g.get("isSSDCache")]
        cache = p.get("cache") or {}
        scrub = p.get("dataScrubbing") or {}
        last = scrub.get("lastTaskRun") or {}
        pools.append({
            "number": p.get("number"),
            "status": str(p.get("status") or "unknown"),
            "data_status": str(p.get("dataStatus") or "unknown"),
            "capacity": _int(p.get("capacity")) or 0,
            "usage": _int(p.get("usage")) or 0,
            "raid": [{"level": g.get("currentLevel"), "can_lose": _int(g.get("currentProtection")),
                      "expected_can_lose": _int(g.get("expectedProtection")), "progress": g.get("progress")}
                     for g in groups],
            "cache": {"status": cache.get("status"), "mode": cache.get("mode")} if cache.get("status") else None,
            "scrub": {"status": scrub.get("status"), "last": last.get("status"), "last_at": last.get("finishedAt"),
                      "next": scrub.get("nextRun")} if scrub else None,
        })
    disks = [_disk(d, False) for d in raw.get("disks") or []]
    disks += [_disk(d, True) for d in raw.get("cacheSlots") or [] if d.get("model") or d.get("state")]
    return {"pools": pools, "disks": disks}


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "api_key")
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "application/json"}
    # The UNAS uses a self-signed certificate unless you replaced it.
    async with client(cfg["url"], headers, cfg.get("verify_tls", False)) as c:
        return parse(await get_json(c, PATH))
