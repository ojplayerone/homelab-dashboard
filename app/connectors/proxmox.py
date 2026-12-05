"""Proxmox VE (read-only API token, role PVEAuditor on /)."""
from __future__ import annotations

import asyncio
import time

from .base import client, get_json, require


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "token")
    headers = {"Authorization": f"PVEAPIToken={cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        status, resources, ha, tasks = await asyncio.gather(
            get_json(c, "/api2/json/cluster/status"),
            get_json(c, "/api2/json/cluster/resources"),
            get_json(c, "/api2/json/cluster/ha/status/current"),
            get_json(c, "/api2/json/cluster/tasks"),
        )
        status, resources, ha, tasks = (x.get("data", []) for x in (status, resources, ha, tasks))

        cluster = next((s for s in status if s.get("type") == "cluster"), {})
        nodes_online = [s["name"] for s in status if s.get("type") == "node" and s.get("online")]

        async def node_repl(node: str):
            try:
                data = await get_json(c, f"/api2/json/nodes/{node}/replication")
                return data.get("data", [])
            except Exception:
                return []

        repl_lists = await asyncio.gather(*(node_repl(n) for n in nodes_online))

    hidden = set(cfg.get("hide_storage") or [])
    nodes, guests, storage = [], [], []
    for r in resources:
        t = r.get("type")
        if t == "node":
            nodes.append({
                "name": r.get("node"), "status": r.get("status"),
                "cpu": r.get("cpu", 0), "maxcpu": r.get("maxcpu", 0),
                "mem": r.get("mem", 0), "maxmem": r.get("maxmem", 0),
                "disk": r.get("disk", 0), "maxdisk": r.get("maxdisk", 0),
                "uptime": r.get("uptime", 0),
            })
        elif t in ("qemu", "lxc"):
            guests.append({
                "vmid": r.get("vmid"), "name": r.get("name"), "type": "VM" if t == "qemu" else "CT",
                "status": r.get("status"), "node": r.get("node"),
                "cpu": r.get("cpu", 0), "maxcpu": r.get("maxcpu", 0),
                "mem": r.get("mem", 0), "maxmem": r.get("maxmem", 0),
                "uptime": r.get("uptime", 0), "hastate": r.get("hastate"),
                "template": bool(r.get("template")),
            })
        elif t == "storage" and r.get("storage") not in hidden:
            storage.append({
                "storage": r.get("storage"), "node": r.get("node"), "status": r.get("status"),
                "disk": r.get("disk", 0), "maxdisk": r.get("maxdisk", 0),
                "shared": bool(r.get("shared")), "plugin": r.get("plugintype"),
            })

    ha_services = [
        {"sid": h.get("sid"), "state": h.get("state"), "node": h.get("node"), "status": h.get("status")}
        for h in ha if h.get("type") == "service"
    ]
    replication = []
    for lst in repl_lists:
        for j in lst:
            replication.append({
                "id": j.get("id"), "guest": j.get("guest"), "target": j.get("target"),
                "last_sync": j.get("last_sync", 0), "fail_count": j.get("fail_count", 0),
                "error": (j.get("error") or "")[:200],
            })
    day_ago = time.time() - 86400
    failed_tasks = [
        {"type": t.get("type"), "id": t.get("id"), "node": t.get("node"),
         "status": (t.get("status") or "")[:120], "time": t.get("starttime", 0)}
        for t in tasks
        if t.get("endtime") and t.get("status") not in (None, "OK") and t.get("starttime", 0) > day_ago
        and not str(t.get("status", "")).startswith("WARNINGS")
    ][:20]

    guests.sort(key=lambda g: g["vmid"] or 0)
    nodes.sort(key=lambda n: n["name"] or "")
    return {
        "cluster": {"name": cluster.get("name"), "quorate": bool(cluster.get("quorate")),
                    "nodes": cluster.get("nodes"), "version": cluster.get("version")},
        "nodes": nodes, "guests": [g for g in guests if not g["template"]],
        "storage": storage, "ha": ha_services, "replication": replication,
        "failed_tasks": failed_tasks,
    }


async def fetch_updates(cfg: dict) -> dict:
    """Pending apt packages per node (from Proxmox's own daily apt refresh; reading does not trigger one)."""
    require(cfg, "url", "token")
    headers = {"Authorization": f"PVEAPIToken={cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        status = (await get_json(c, "/api2/json/cluster/status")).get("data", [])
        nodes = [s["name"] for s in status if s.get("type") == "node" and s.get("online")]

        async def one(node: str):
            try:
                pkgs = (await get_json(c, f"/api2/json/nodes/{node}/apt/update")).get("data", [])
            except Exception as exc:  # noqa: BLE001
                return {"node": node, "error": str(exc) if hasattr(exc, "args") else "error", "packages": []}
            return {"node": node, "error": None, "packages": [
                {"name": p.get("Package"), "current": p.get("OldVersion"), "latest": p.get("Version"),
                 "priority": p.get("Priority"), "origin": p.get("Origin")} for p in pkgs]}

        return {"nodes": list(await asyncio.gather(*(one(n) for n in nodes)))}
