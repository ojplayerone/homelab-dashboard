"""UniFi Protect official Integration API (same API key as Network).
Protect rate-limits bursts, so requests run a few at a time and the source refreshes every 60 s by default."""

from __future__ import annotations

import asyncio
import time

from .base import ConnectorError, client, get_json, require

BASE = "/proxy/protect/integration/v1"
KINDS = {"cameras": "Camera", "sensors": "Sensor", "lights": "Light", "chimes": "Chime", "sirens": "Siren",
         "viewers": "Viewer"}


def _state(d: dict) -> str:
    st = str(d.get("state") or ("CONNECTED" if d.get("isConnected") else "UNKNOWN")).upper()
    return "online" if st in ("CONNECTED", "ONLINE") else st.lower()


def _battery(d: dict):
    b = d.get("batteryStatus") or (d.get("wirelessConnectionState") or {}).get("batteryStatus") or {}
    if isinstance(b, dict):
        return b.get("percentage"), bool(b.get("isLow"))
    return None, False


def _signal(d: dict):
    s = ((d.get("wirelessConnectionState") or {}).get("signalState") or {})
    return s.get("signalQuality"), s.get("signalStrength")


def _iso_or_ms(v):
    if isinstance(v, (int, float)) and v > 10**11:
        return v / 1000
    return v


def _device(kind: str, d: dict) -> dict:
    batt, low = _battery(d)
    quality, strength = _signal(d)
    out = {
        "id": d.get("id"), "kind": KINDS[kind], "name": d.get("name") or d.get("displayName") or d.get("id"),
        "model": d.get("type") or d.get("marketName") or "", "state": _state(d),
        "battery": batt, "battery_low": low, "signal": quality, "rssi": strength,
    }
    if kind == "cameras":
        ff = d.get("featureFlags") or {}
        out.update({
            "mic": d.get("isMicEnabled"), "hdr": d.get("hdrType"), "video_mode": d.get("videoMode"),
            "smart": (d.get("smartDetectSettings") or {}).get("objectTypes") or [],
            "smart_audio": (d.get("smartDetectSettings") or {}).get("audioTypes") or [],
            "package_cam": bool(d.get("hasPackageCamera")), "speaker": ff.get("hasSpeaker"),
            "snapshot": bool(ff.get("supportFullHdSnapshot", True)) and _state(d) == "online",
        })
    elif kind == "sensors":
        stats = d.get("stats") or {}
        ff = d.get("featureFlags") or {}
        out.update({
            "open": d.get("isOpened"), "open_changed": d.get("openStatusChangedAt"),
            "motion": d.get("isMotionDetected"), "mount": d.get("mountType"),
            "temperature": (stats.get("temperature") or {}).get("value"),
            "humidity": (stats.get("humidity") or {}).get("value"),
            "light": (stats.get("light") or {}).get("value"),
            "env": any(k in ff for k in ("temperature", "humidity")),
            "leak": bool(d.get("leakDetectedAt") or d.get("externalLeakDetectedAt")),
            "tamper": bool(d.get("tamperingDetectedAt")),
            "alarm": bool(d.get("alarmTriggeredAt")),
        })
    elif kind == "lights":
        mode = d.get("lightModeSettings") or {}
        dev = d.get("lightDeviceSettings") or {}
        out.update({
            "on": d.get("isLightOn"), "dark": d.get("isDark"), "mode": mode.get("mode"), "when": mode.get("enableAt"),
            "pir": dev.get("pirSensitivity"), "duration": dev.get("pirDuration"),
            "last_motion": _iso_or_ms(d.get("lastMotion")), "motion": d.get("isPirMotionDetected"),
        })
    elif kind == "chimes":
        rings = d.get("ringSettings") or []
        out.update({"cameras": len(d.get("cameraIds") or []),
                    "volume": max((r.get("volume") or 0 for r in rings if isinstance(r, dict)), default=None)})
    elif kind == "sirens":
        st = d.get("sirenStatus") or {}
        out.update({"volume": d.get("volume"), "active": bool(st.get("isActive")),
                    "connection": d.get("connectionType")})
    return out


async def fetch(cfg: dict) -> dict:
    require(cfg, "url", "api_key")
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "application/json"}
    sem = asyncio.Semaphore(2)
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:

        async def get(path: str):
            async with sem:
                return await get_json(c, f"{BASE}/{path}")

        results = await asyncio.gather(get("meta/info"), get("nvrs"), *(get(k) for k in KINDS),
                                       return_exceptions=True)
    info = results[0] if isinstance(results[0], dict) else {}
    nvr = results[1] if isinstance(results[1], dict) else {}
    devices, errors = [], []
    for kind, res in zip(KINDS, results[2:], strict=True):
        if isinstance(res, Exception):
            if kind == "cameras":
                raise res if isinstance(res, ConnectorError) else ConnectorError(type(res).__name__)
            if "404" not in str(res):
                errors.append(f"{kind}: {res}")
            continue
        items = res if isinstance(res, list) else res.get("data", [])
        devices += [_device(kind, d) for d in items if isinstance(d, dict)]
    order = list(KINDS.values())
    devices.sort(key=lambda x: (order.index(x["kind"]), x["state"] != "online", str(x["name"])))
    arm = nvr.get("armMode") or {}
    return {
        "version": info.get("applicationVersion"), "devices": devices, "errors": errors,
        "nvr": {"name": nvr.get("name"), "model": nvr.get("type"),
                "external_alarm": bool((nvr.get("featureFlags") or {}).get("useExternalAlarmManager")),
                "arm_status": arm.get("status"), "breach": bool(arm.get("breachDetectedAt"))},
        "fetched": time.time(),
    }


async def snapshot(cfg: dict, camera_id: str) -> bytes:
    headers = {"X-API-KEY": cfg["api_key"], "Accept": "image/jpeg"}
    async with client(cfg["url"], headers, cfg.get("verify_tls", True)) as c:
        try:
            r = await c.get(f"{BASE}/cameras/{camera_id}/snapshot")
        except Exception:  # noqa: BLE001
            raise ConnectorError("snapshot unavailable") from None
    if r.status_code != 200 or not r.headers.get("content-type", "").startswith("image/"):
        raise ConnectorError(f"snapshot HTTP {r.status_code}")
    return r.content
