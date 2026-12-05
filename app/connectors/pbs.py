"""Proxmox Backup Server (API token with role DatastoreAudit on /datastore)."""
from __future__ import annotations

import asyncio

from .base import client, get_json, require


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "token")
    headers = {"Authorization": f"PBSAPIToken={cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        usage = (await get_json(c, "/api2/json/status/datastore-usage")).get("data", [])
        stores = [u.get("store") for u in usage if u.get("store")]

        async def groups(store: str):
            try:
                return store, (await get_json(c, f"/api2/json/admin/datastore/{store}/groups")).get("data", [])
            except Exception:
                return store, []

        group_lists = await asyncio.gather(*(groups(s) for s in stores))
        try:
            apt = (await get_json(c, "/api2/json/nodes/localhost/apt/update")).get("data", [])
        except Exception:  # noqa: BLE001 - needs Sys.Audit, optional
            apt = None

    datastores = [
        {"store": u.get("store"), "total": u.get("total", 0), "used": u.get("used", 0),
         "avail": u.get("avail", 0), "error": u.get("error")}
        for u in usage
    ]
    backups = []
    for store, glist in group_lists:
        for g in glist:
            backups.append({
                "store": store, "type": g.get("backup-type"), "id": g.get("backup-id"),
                "last": g.get("last-backup", 0), "count": g.get("backup-count", 0),
                "comment": g.get("comment") or "", "owner": g.get("owner"),
            })
    backups.sort(key=lambda b: (b["type"] or "", int(b["id"]) if str(b["id"]).isdigit() else 0))
    packages = None if apt is None else [
        {"name": p.get("Package"), "current": p.get("OldVersion"), "latest": p.get("Version")} for p in apt]
    return {"datastores": datastores, "backups": backups, "packages": packages}
