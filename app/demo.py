"""Generic sample data for DASH_DEMO=true (screenshots, trying the UI, the public template).
Nothing here describes a real network."""
from __future__ import annotations

import math
import random
import time

GB = 1024 ** 3
TB = 1024 ** 4


def _wave(seed: float, base: float, amp: float) -> float:
    t = time.time() / 60
    return max(0.01, min(0.99, base + amp * math.sin(t + seed) + random.uniform(-0.03, 0.03)))


def proxmox() -> dict:
    now = time.time()
    nodes = [
        {"name": f"pve{i}", "status": "online", "cpu": _wave(i, 0.18 + i * 0.06, 0.08), "maxcpu": 20,
         "mem": int(64 * GB * _wave(i * 2, 0.42, 0.05)), "maxmem": 64 * GB,
         "disk": int(96 * GB * (0.18 + i * 0.03)), "maxdisk": 96 * GB, "uptime": 86400 * (3 + i)}
        for i in (1, 2, 3)
    ]
    guests = [
        (100, "docker-host", "VM", "pve1", 8, 16), (200, "home-assistant", "VM", "pve3", 4, 8),
        (400, "web-host", "VM", "pve2", 2, 8), (500, "backup-server", "VM", "pve3", 2, 4),
        (103, "cloudflared", "CT", "pve2", 1, 1), (104, "monitoring", "CT", "pve2", 1, 1),
        (106, "remote-gateway", "CT", "pve2", 2, 4), (107, "metrics-hub", "CT", "pve3", 2, 2),
    ]
    g_out = [
        {"vmid": v, "name": n, "type": t, "status": "running", "node": node,
         "cpu": _wave(v, 0.08, 0.05), "maxcpu": c, "mem": int(m * GB * _wave(v / 7, 0.5, 0.1)),
         "maxmem": m * GB, "uptime": 86400 * 2 + v, "hastate": "started", "template": False}
        for v, n, t, node, c, m in guests
    ]
    storage = []
    for i in (1, 2, 3):
        storage.append({"storage": "tank", "node": f"pve{i}", "status": "available",
                        "disk": int(1.8 * TB * (0.12 + i * 0.05)), "maxdisk": int(1.8 * TB), "shared": False,
                        "plugin": "zfspool"})
    storage.append({"storage": "nas-backups", "node": "pve1", "status": "available", "disk": int(3.1 * TB),
                    "maxdisk": int(30 * TB), "shared": True, "plugin": "nfs"})
    repl = [
        {"id": f"{v}-{k}", "guest": v, "target": tgt, "last_sync": int(now - random.randint(600, 6500)),
         "fail_count": 0, "error": ""}
        for v, _, _, node, _, _ in guests for k, tgt in enumerate(x for x in ("pve1", "pve2", "pve3") if x != node)
    ]
    return {
        "cluster": {"name": "homelab", "quorate": True, "nodes": 3, "version": 42},
        "nodes": nodes, "guests": g_out, "storage": storage,
        "ha": [{"sid": f"{'vm' if t == 'VM' else 'ct'}:{v}", "state": "started", "node": node, "status": "started"}
               for v, _, t, node, _, _ in guests],
        "replication": repl, "failed_tasks": [],
    }


def pbs() -> dict:
    now = time.time()
    ids = [("vm", 100), ("vm", 200), ("vm", 400), ("ct", 103), ("ct", 104), ("ct", 106), ("ct", 107)]
    return {
        "datastores": [{"store": "nas", "total": 500 * GB, "used": 118 * GB, "avail": 382 * GB, "error": None}],
        "backups": [{"store": "nas", "type": t, "id": str(i), "last": int(now - 3600 * random.uniform(6, 9)),
                     "count": 9, "comment": "", "owner": "backup@pbs!cluster"} for t, i in ids],
    }


def portainer() -> dict:
    def ct(name, image, stack, ports, state="running"):
        return {"name": name, "image": image, "state": state,
                "status": "Up 2 days" if state == "running" else "Exited (0) 3 hours ago",
                "stack": stack, "ports": ports, "created": 0}

    return {"instances": [
        {"name": "docker-host", "url": "https://192.168.1.50:9443", "hosts": [{
            "endpoint": "local", "up": True, "error": None, "containers": [
                ct("immich_server", "ghcr.io/immich-app/immich-server:release", "immich", [2283]),
                ct("immich_machine_learning", "ghcr.io/immich-app/immich-machine-learning:release", "immich", []),
                ct("immich_postgres", "ghcr.io/immich-app/postgres:16", "immich", []),
                ct("immich_redis", "valkey/valkey:8", "immich", []),
                ct("jellyfin", "jellyfin/jellyfin:latest", "jellyfin", [8096]),
                ct("homelab-dashboard", "homelab-dashboard:latest", "dashboard", []),
                ct("caddy", "caddy:2", "dashboard", [8443]),
                ct("portainer", "portainer/portainer-ce:2.45.4", None, [9443]),
            ]}]},
        {"name": "web-host", "url": "https://192.168.1.51:9443", "hosts": [{
            "endpoint": "local", "up": True, "error": None, "containers": [
                ct("portainer", "portainer/portainer-ce:2.45.4", None, [9443]),
                ct("test-nginx", "nginx:alpine", "sandbox", [], state="exited"),
            ]}]},
    ]}


def homeassistant() -> dict:
    ents = [
        ("alarm_control_panel.home_alarm", "disarmed", "Home Alarm", None),
        ("person.alex", "home", "Alex", None), ("person.sam", "not_home", "Sam", None),
        ("binary_sensor.front_door", "off", "Front door", "door"),
        ("binary_sensor.back_door", "off", "Back door", "door"),
        ("binary_sensor.kitchen_window", "on", "Kitchen window", "window"),
        ("binary_sensor.garage", "off", "Garage", "garage_door"),
        ("binary_sensor.hall_motion", "off", "Hall motion", "motion"),
    ]
    return {
        "version": "2026.12.0", "location": "Home",
        "entities": [{"entity_id": e, "state": s, "name": n, "device_class": d, "unit": None, "picture": None,
                      "changed": None} for e, s, n, d in ents],
        "entity_count": 412, "unavailable": ["sensor.old_plug_power", "switch.old_plug"], "unavailable_count": 2,
        "lights_on": 3, "domains": {"sensor": 188, "binary_sensor": 61, "switch": 34, "automation": 22,
                                    "light": 14, "camera": 4, "person": 2, "alarm_control_panel": 1},
    }


def unifi() -> dict:
    d = [
        ("Gateway", "UDM SE", "192.168.1.1", ["switching"]), ("Core Switch", "USW Aggregation", "192.168.1.2", ["switching"]),
        ("PoE Switch", "USW Pro XG 10 PoE", "192.168.1.3", ["switching"]),
        ("Office Switch", "USW Flex 2.5G 8 PoE", "192.168.1.4", ["switching"]),
        ("AP Upstairs", "U7 Pro", "192.168.1.5", ["accessPoint"]), ("AP Downstairs", "U7 Pro", "192.168.1.6", ["accessPoint"]),
        ("NAS", "UNAS Pro 4", "192.168.1.10", []),
    ]
    return {
        "version": "11.1.61", "site": "Default",
        "devices": [{"name": n, "model": m, "ip": ip, "mac": "", "state": "ONLINE", "features": f} for n, m, ip, f in d],
        "clients": 47, "clients_by_type": {"Wireless": 31, "Wired": 14, "Vpn": 2},
    }


def protect() -> dict:
    rows = [
        ("Camera", "Front Door", "G4 Doorbell Pro", "online", None, None, "always"),
        ("Camera", "Driveway", "G6 Instant", "online", None, None, "detections"),
        ("Light", "Garden Floodlight", "UP Floodlight", "online", None, None, None),
        ("Chime", "Hall Chime", "Wi-Fi Chime", "online", None, None, None),
        ("Sensor", "Front Door Sensor", "UP Sense", "online", 88, False, None),
        ("Sensor", "Back Door Sensor", "UP Sense", "online", 74, False, None),
        ("Sensor", "Kitchen Window", "UP Sense", "online", 17, True, None),
    ]
    return {"version": "6.2.88", "errors": [],
            "devices": [{"kind": k, "name": n, "model": m, "state": s, "battery": b, "open": o, "recording": r}
                        for k, n, m, s, b, o, r in rows]}


def github() -> dict:
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 3600 * 5))
    return {"repos": [
        {"name": "homelab-dashboard", "full_name": "example/homelab-dashboard",
         "url": "https://github.com/example/homelab-dashboard",
         "description": "Self-hosted homelab dashboard", "private": False, "language": "Python", "stars": 12,
         "pushed_at": now, "release": {"tag": "v1.1.0", "url": "https://github.com/example/homelab-dashboard",
                                       "published": now},
         "ci": {"status": "completed", "conclusion": "success", "url": "https://github.com/example/homelab-dashboard",
                "name": "CI", "when": now}, "open_prs": 1, "dependabot_alerts": 0},
        {"name": "proxmox-rolling-update", "full_name": "example/proxmox-rolling-update",
         "url": "https://github.com/example/proxmox-rolling-update",
         "description": "Update a Proxmox cluster one node at a time", "private": True, "language": "Shell",
         "stars": 0, "pushed_at": now, "release": None,
         "ci": {"status": "completed", "conclusion": "success", "url": "https://github.com/example",
                "name": "CI", "when": now}, "open_prs": 0, "dependabot_alerts": 0},
    ]}


def pulse() -> dict:
    return {"status": "ok", "version": "6.8.0", "alert_error": None,
            "alerts": [{"level": "warning", "resource": "nas-backups", "message": "Storage usage above 80% forecast in 30 days"}]}


def services() -> dict:
    rows = [
        ("Proxmox", "https://192.168.1.11:8006", "Infrastructure", "server"),
        ("Backup Server", "https://192.168.1.60:8007", "Infrastructure", "archive"),
        ("UniFi", "https://192.168.1.1", "Infrastructure", "network"),
        ("Portainer", "https://192.168.1.50:9443", "Infrastructure", "box"),
        ("Home Assistant", "http://192.168.1.20:8123", "Home", "home"),
        ("Immich", "http://192.168.1.50:2283", "Media", "image"),
        ("Jellyfin", "http://192.168.1.50:8096", "Media", "play"),
        ("Pulse", "http://192.168.1.62:7655", "Monitoring", "activity"),
        ("Beszel", "http://192.168.1.79:8090", "Monitoring", "chart"),
        ("Guacamole", "http://192.168.1.82:8080/guacamole", "Access", "terminal"),
    ]
    return {"services": [{"name": n, "url": u, "group": g, "icon": i, "description": None,
                          "state": "up", "code": 200, "ms": random.randint(3, 40)} for n, u, g, i in rows]}


SOURCES = {"proxmox": proxmox, "pbs": pbs, "portainer": portainer, "homeassistant": homeassistant,
           "unifi": unifi, "protect": protect, "github": github, "pulse": pulse, "services": services}
