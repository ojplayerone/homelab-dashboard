"""labsight-mcp audit counts (GET /stats over the Docker network, own read-only token).

What comes back is counts only: tool names, times, ok/error, durations and failed-login counts.
labsight-mcp never records tool arguments or results, so there is nothing sensitive to show.
"""
from __future__ import annotations

from .base import ConnectorError, client, get_json, require


def _int(v: object) -> int:
    return v if isinstance(v, int) and v >= 0 else 0


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "token")
    async with client(cfg["url"], {"Authorization": f"Bearer {cfg['token']}"}, cfg.get("verify_tls", True)) as c:
        raw = await get_json(c, "/stats")
    if not isinstance(raw, dict):
        raise ConnectorError("unexpected answer from /stats")
    af = raw.get("auth_failures") if isinstance(raw.get("auth_failures"), dict) else {}
    recent = [
        {"t": r.get("t"), "tool": str(r.get("tool", ""))[:60], "ok": bool(r.get("ok")), "ms": r.get("ms")}
        for r in (raw.get("recent") or [])[:50] if isinstance(r, dict)
    ]
    return {
        "version": str(raw.get("version") or "")[:20],
        "started": raw.get("started"),
        "uptime_seconds": _int(raw.get("uptime_seconds")),
        "calls_total": _int(raw.get("calls_total")),
        "errors_total": _int(raw.get("errors_total")),
        "per_tool": {str(k)[:60]: _int(v) for k, v in (raw.get("per_tool") or {}).items()},
        "per_day": {str(k)[:10]: _int(v) for k, v in (raw.get("per_day") or {}).items()},
        "recent": recent,
        "auth_failures": {**{k: _int(af.get(k)) for k in ("total", "last_hour", "last_24h")},
                          "last_at": af.get("last_at")},
    }
