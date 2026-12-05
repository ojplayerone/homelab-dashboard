"""UniFi Network official Integration API (API key from Settings > Integrations).
Reads devices with live statistics, ports and radios, clients, networks (VLANs) and Wi-Fi."""

from __future__ import annotations

import asyncio

from .base import ConnectorError, client, get_json, require

BASE = "/proxy/network/integration/v1"


async def _opt(c, path: str, **params):
    try:
        return await get_json(c, path, **params)
    except ConnectorError:
        return None


def _ports(detail: dict) -> list[dict]:
    ports = ((detail or {}).get("interfaces") or {}).get("ports") or []
    out = []
    for p in ports:
        if not isinstance(p, dict):
            continue
        poe = p.get("poe") if isinstance(p.get("poe"), dict) else {}
        out.append({
            "idx": p.get("idx"), "state": p.get("state"), "connector": p.get("connector"),
            "speed": p.get("speedMbps"), "max": p.get("maxSpeedMbps"),
            "poe": poe.get("state") or (poe.get("enabled") and "ON") or None,
        })
    return sorted(out, key=lambda x: x["idx"] or 0)


def _radios(detail: dict, stats: dict) -> list[dict]:
    radios = ((detail or {}).get("interfaces") or {}).get("radios") or []
    retries = {r.get("frequencyGHz"): r.get("txRetriesPct")
               for r in ((stats or {}).get("interfaces") or {}).get("radios") or [] if isinstance(r, dict)}
    return [{"ghz": r.get("frequencyGHz"), "channel": r.get("channel"), "width": r.get("channelWidthMHz"),
             "standard": r.get("wlanStandard"), "retries": retries.get(r.get("frequencyGHz"))}
            for r in radios if isinstance(r, dict)]


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "api_key")
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "application/json"}
    sem = asyncio.Semaphore(4)  # stay polite to the console

    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:

        async def get(path: str, **params):
            async with sem:
                return await _opt(c, path, **params)

        info, sites = await asyncio.gather(get_json(c, f"{BASE}/info"), get_json(c, f"{BASE}/sites", limit=50))
        site_list = sites.get("data", [])
        wanted = cfg.get("site")
        site = next((s for s in site_list if wanted in (s.get("name"), s.get("internalReference"), s.get("id"))),
                    site_list[0] if site_list else None)
        if not site:
            return {"version": info.get("applicationVersion"), "site": None, "devices": [], "clients": 0}
        sid = site["id"]
        devices = await get_json(c, f"{BASE}/sites/{sid}/devices", limit=200)
        dev_list = devices.get("data", [])
        details, stats, clients, networks, wifi = await asyncio.gather(
            asyncio.gather(*(get(f"{BASE}/sites/{sid}/devices/{d['id']}") for d in dev_list)),
            asyncio.gather(*(get(f"{BASE}/sites/{sid}/devices/{d['id']}/statistics/latest") for d in dev_list)),
            get(f"{BASE}/sites/{sid}/clients", limit=200),
            get(f"{BASE}/sites/{sid}/networks", limit=100),
            get(f"{BASE}/sites/{sid}/wifi/broadcasts", limit=100),
        )

    names = {d["id"]: d.get("name") or d.get("model") for d in dev_list}
    client_rows = (clients or {}).get("data", [])
    per_device: dict[str, int] = {}
    for cl in client_rows:
        per_device[cl.get("uplinkDeviceId")] = per_device.get(cl.get("uplinkDeviceId"), 0) + 1

    dev = []
    for d, det, st in zip(dev_list, details, stats, strict=True):
        det, st = det or {}, st or {}
        uplink = st.get("uplink") or {}
        dev.append({
            "id": d["id"], "name": (d.get("name") or "").strip(), "model": d.get("model"),
            "ip": d.get("ipAddress"), "mac": d.get("macAddress"), "state": d.get("state"),
            "features": d.get("features") or [],
            "firmware": d.get("firmwareVersion"), "update": bool(d.get("firmwareUpdatable")),
            "uptime": st.get("uptimeSec"), "cpu": st.get("cpuUtilizationPct"), "mem": st.get("memoryUtilizationPct"),
            "load": st.get("loadAverage5Min"), "tx": uplink.get("txRateBps"), "rx": uplink.get("rxRateBps"),
            "uplink_to": names.get((det.get("uplink") or {}).get("deviceId")),
            "ports": _ports(det), "radios": _radios(det, st), "clients": per_device.get(d["id"], 0),
        })
    dev.sort(key=lambda x: (x["state"] != "ONLINE", x["name"] or ""))

    by_type: dict[str, int] = {}
    rows = []
    for cl in client_rows:
        t = (cl.get("type") or "OTHER").title()
        by_type[t] = by_type.get(t, 0) + 1
        rows.append({"name": cl.get("name") or cl.get("macAddress"), "type": t, "ip": cl.get("ipAddress"),
                     "since": cl.get("connectedAt"), "via": names.get(cl.get("uplinkDeviceId")),
                     "access": (cl.get("access") or {}).get("type")})
    rows.sort(key=lambda r: (r["via"] or "~", r["name"] or ""))

    net_rows = [{"id": n.get("id"), "name": n.get("name"), "vlan": n.get("vlanId"), "enabled": n.get("enabled"),
                 "default": n.get("default"), "management": n.get("management")}
                for n in (networks or {}).get("data", [])]
    net_names = {n["id"]: n["name"] for n in net_rows}
    default_net = next((n["name"] for n in net_rows if n.get("default")), None) or next(
        (n["name"] for n in net_rows if n.get("vlan") == 1), "default")
    net_rows.sort(key=lambda n: n["vlan"] if isinstance(n["vlan"], int) else 0)
    wifi_rows = [{"name": w.get("name"), "enabled": w.get("enabled"),
                  "security": ((w.get("securityConfiguration") or {}).get("type") or "").replace("_", " "),
                  "bands": w.get("broadcastingFrequenciesGHz") or [],
                  "network": net_names.get((w.get("network") or {}).get("networkId"), default_net)}
                 for w in (wifi or {}).get("data", [])]

    for n in net_rows:
        n.pop("id", None)
    return {
        "version": info.get("applicationVersion"), "site": site.get("name"), "devices": dev,
        "clients": (clients or {}).get("totalCount", len(client_rows)), "clients_by_type": by_type,
        "client_list": rows, "networks": net_rows, "wifi": wifi_rows,
    }
