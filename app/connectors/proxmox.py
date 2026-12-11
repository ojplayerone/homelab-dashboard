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


# ---------------------------------------------------------------- disks / S.M.A.R.T.
_NVME_FIELDS = {  # smartctl NVMe health log line -> our key
    "critical warning": "critical_warning", "temperature": "temp_c", "available spare": "spare_pct",
    "available spare threshold": "spare_threshold_pct", "percentage used": "used_pct",
    "power on hours": "power_on_hours", "unsafe shutdowns": "unsafe_shutdowns",
    "media and data integrity errors": "media_errors", "power cycles": "power_cycles",
}
_ATA_IDS = {  # SMART attribute id -> our key (raw value)
    5: "reallocated", 9: "power_on_hours", 194: "temp_c", 190: "temp_c", 197: "pending", 198: "uncorrectable",
    199: "crc_errors", 12: "power_cycles", 192: "unsafe_shutdowns",
}


def _num(text: str) -> int | None:
    """'1,234', '38 Celsius', '1%', '0x00', '123 (Min/Max 20/40)' -> int."""
    t = str(text).strip()
    if t.lower().startswith("0x"):
        try:
            return int(t.split()[0], 16)
        except ValueError:
            return None
    digits = ""
    for ch in t.replace(",", ""):
        if ch.isdigit():
            digits += ch
        elif digits:
            break
    return int(digits) if digits else None


def parse_smart(smart: dict) -> dict:
    """Health numbers from /nodes/<node>/disks/smart (NVMe text block or ATA attribute list)."""
    out: dict = {}
    if smart.get("type") == "text":
        for line in str(smart.get("text") or "").splitlines():
            key, sep, val = line.partition(":")
            k = _NVME_FIELDS.get(key.strip().lower())
            if sep and k and k not in out:
                out[k] = _num(val)
    for a in smart.get("attributes") or []:
        try:
            k = _ATA_IDS.get(int(a.get("id")))
        except (TypeError, ValueError):
            continue
        if k and k not in out:
            out[k] = _num(a.get("raw", ""))
    return out


async def fetch_disks(cfg: dict) -> dict:
    """Physical disks per node with S.M.A.R.T. health (PVEAuditor / Sys.Audit is enough)."""
    require(cfg, "url", "token")
    headers = {"Authorization": f"PVEAPIToken={cfg['token']}"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        status = (await get_json(c, "/api2/json/cluster/status")).get("data", [])
        nodes = sorted(s["name"] for s in status if s.get("type") == "node" and s.get("online"))

        async def smart(node: str, dev: str) -> dict:
            try:
                return (await get_json(c, f"/api2/json/nodes/{node}/disks/smart", disk=dev)).get("data") or {}
            except Exception:  # noqa: BLE001  one unreadable disk must not hide the others
                return {}

        async def one(node: str) -> list[dict]:
            try:
                disks = (await get_json(c, f"/api2/json/nodes/{node}/disks/list")).get("data", [])
            except Exception as exc:  # noqa: BLE001
                return [{"node": node, "error": str(exc)[:120] or "unreadable"}]
            disks = [d for d in disks if d.get("type") in ("nvme", "ssd", "hdd") and d.get("devpath")]
            details = await asyncio.gather(*(smart(node, d["devpath"]) for d in disks))
            rows = []
            for d, s in zip(disks, details, strict=True):
                wear = d.get("wearout")
                rows.append({
                    "node": node, "dev": d.get("devpath"), "model": (d.get("model") or "").strip(),
                    "serial": d.get("serial"), "type": d.get("type"), "size": d.get("size", 0),
                    "used_for": d.get("used") or "",
                    "health": str(s.get("health") or d.get("health") or "UNKNOWN").upper(),
                    "life_left_pct": wear if isinstance(wear, int) else None,
                    **parse_smart(s),
                })
            return rows

        per_node = await asyncio.gather(*(one(n) for n in nodes))
    return {"disks": [d for rows in per_node for d in rows]}
