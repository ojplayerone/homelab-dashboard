"""Up/down + latency checks for the service links (no credentials sent)."""
from __future__ import annotations

import asyncio
import time

import httpx


async def _check(svc: dict) -> dict:
    out = {k: svc.get(k) for k in ("name", "url", "group", "icon", "description")}
    out["group"] = out["group"] or "Services"
    target = svc.get("check_url") or svc.get("url")
    if svc.get("check", True) is False or not target:
        out.update(state="unchecked", ms=None, code=None)
        return out
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(verify=svc.get("verify_tls", False), timeout=httpx.Timeout(4.0),
                                     follow_redirects=False) as c:
            r = await c.get(target)
        out.update(state="up" if r.status_code < 500 else "down", code=r.status_code)
    except httpx.HTTPError as exc:
        out.update(state="down", code=None, error=type(exc).__name__)
    out["ms"] = round((time.perf_counter() - start) * 1000)
    return out


async def fetch(services: list[dict]) -> dict:
    return {"services": list(await asyncio.gather(*(_check(s) for s in services)))}
