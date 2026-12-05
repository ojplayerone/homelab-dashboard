"""Portainer CE (access token of a read-only user, one entry per Portainer instance)."""
from __future__ import annotations

import asyncio

from .base import ConnectorError, client, get_json, require


async def _one(inst: dict) -> dict:
    require(inst, "url", "api_key")
    async with client(inst["url"], {"X-API-Key": inst["api_key"]}, inst.get("verify_tls", True)) as c:
        endpoints = await get_json(c, "/api/endpoints")
        hosts = []
        for ep in endpoints:
            eid = ep.get("Id")
            containers = []
            ep_error = None
            try:
                raw = await get_json(c, f"/api/endpoints/{eid}/docker/containers/json", all=1)
                for ct in raw:
                    ports = sorted({p.get("PublicPort") for p in ct.get("Ports", []) if p.get("PublicPort")})
                    containers.append({
                        "name": (ct.get("Names") or ["?"])[0].lstrip("/"),
                        "image": ct.get("Image"), "state": ct.get("State"), "status": ct.get("Status"),
                        "stack": (ct.get("Labels") or {}).get("com.docker.compose.project"),
                        "ports": ports, "created": ct.get("Created", 0),
                    })
            except ConnectorError as exc:
                ep_error = str(exc)
            containers.sort(key=lambda x: (x["stack"] or "~", x["name"]))
            hosts.append({"endpoint": ep.get("Name"), "up": ep.get("Status") == 1,
                          "containers": containers, "error": ep_error})
    return {"name": inst.get("name") or inst["url"], "url": inst.get("link") or inst["url"], "hosts": hosts}


async def fetch(instances: list[dict]) -> dict:
    results = await asyncio.gather(*(_one(i) for i in instances), return_exceptions=True)
    out = []
    for inst, res in zip(instances, results, strict=True):
        if isinstance(res, Exception):
            out.append({"name": inst.get("name") or inst.get("url"), "url": inst.get("url"), "hosts": [],
                        "error": str(res) if isinstance(res, ConnectorError) else type(res).__name__})
        else:
            out.append(res)
    return {"instances": out}
