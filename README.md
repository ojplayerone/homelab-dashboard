# Homelab Dashboard

[![CI](https://github.com/ojplayerone/homelab-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/ojplayerone/homelab-dashboard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Python 3.13](https://img.shields.io/badge/python-3.13-3776AB?logo=python&logoColor=white)
![Docker](https://img.shields.io/badge/docker-compose-2496ED?logo=docker&logoColor=white)

One self-hosted page for the whole lab: **Proxmox VE, Proxmox Backup Server, Portainer, UniFi Network & Protect, Home Assistant and GitHub**, plus service up/down checks and your own Markdown notes. Light and dark theme, login with optional 2FA, HTTPS only.

| | |
|---|---|
| ![VMs](docs/screenshots/vms-light.png) | ![Protect](docs/screenshots/protect-dark.png) |
| ![GitHub](docs/screenshots/github-light.png) | ![Containers](docs/screenshots/containers-dark.png) |

_Screenshots use the built-in demo data (`DASH_DEMO=true`)._

## How it keeps secrets out of git

| What | Where it lives | In git? |
|---|---|---|
| App code, Dockerfile, compose, Caddyfile, examples | this repo | ✅ |
| Login hash, TOTP secret, all API tokens | `.env` on the server (`chmod 600`) | ❌ git-ignored |
| Your IPs, URLs, entity names | `config/config.yaml` on the server | ❌ git-ignored |
| Your inventory, runbooks, findings | `notes/*.md` on the server | ❌ git-ignored |
| HTTPS certificates and local CA | Docker volume `caddy_data` | ❌ |

`config.yaml` refers to secrets as `${NAME}`; the values are read from `.env` when the app starts. The repo contains nothing about any real network.

## Security model

- **HTTPS only.** Caddy terminates TLS with its own local CA (`tls internal`) on port **8443**. There is no plain-HTTP port. HSTS is on.
- **App not exposed.** The app container has no published port; only Caddy reaches it on a private Docker network.
- **Network allow-list.** Caddy answers only `DASH_ALLOWED_NETS` (default: private ranges, so LAN + VPN). Don't port-forward or tunnel it.
- **Login.**
  - One owner account. The password is stored only as an **argon2** hash, with optional **TOTP** 2FA.
  - Sessions are server-side, in **HttpOnly + Secure + SameSite=Strict** cookies, and expire after 12 h (`DASH_SESSION_HOURS`). A restart logs everyone out.
  - **Idle sign-out:** after `DASH_IDLE_MINUTES` (default 15) without mouse, keyboard, touch or scroll input the session ends on the server, and the page warns you a minute before. The page's auto-refresh does not count as activity, so a dashboard left open on a screen signs itself out. Set it to `0` to turn this off (for example for a wall display).
  - **5 failed logins** from one IP lock that IP out for 15 minutes.
- **Hardened page.**
  - Strict **Content-Security-Policy**: no inline scripts, no CDNs, no external fonts.
  - Every POST needs a custom header, which blocks cross-site requests.
  - Page and API responses are marked `no-store`.
- **Least privilege.**
  - Read-only API tokens everywhere (see below). The dashboard never changes anything.
  - Containers run read-only, drop all capabilities except the one Caddy's binary needs, use `no-new-privileges`, and the app runs as a non-root user.
- **Error messages are scrubbed.** Connector errors show only the HTTP status or error type, never headers or tokens.

## Install (on a Docker host, e.g. an Ubuntu VM)

```bash
# 1. Get the code
sudo mkdir -p /opt/homelab-dashboard && sudo chown $USER: /opt/homelab-dashboard
git clone https://github.com/<YOU>/homelab-dashboard.git /opt/homelab-dashboard
cd /opt/homelab-dashboard

# 2. Create your private files
cp .env.example .env && chmod 600 .env
cp config/config.example.yaml config/config.yaml
mkdir -p notes

# 3. Build, then create the password hash (and optionally 2FA)
docker compose build
docker compose run --rm --no-deps dashboard python -m app.cli hash-password
docker compose run --rm --no-deps dashboard python -m app.cli totp-setup     # optional
#    -> paste the printed lines into .env, and set DASH_HOST and DASH_USERNAME

# 4. Fill in config/config.yaml and the tokens in .env (next section), then start
docker compose up -d
docker compose logs -f dashboard
```

Open `https://<DASH_HOST>:8443`. Until you trust the local CA, the browser will warn about the certificate (see below).

**Try it first:** set `DASH_DEMO=true` in `.env` to run with sample data and no tokens.

## Read-only credentials for each source

| Source | Create | Permission |
|---|---|---|
| **Proxmox VE** | Datacenter → Permissions → Users: `dashboard@pve` (no password needed). API Tokens: token `dash` **with Privilege Separation**. Permissions: add both the user and the token, path `/`, role **PVEAuditor** | read-only |
| **PBS** | Configuration → Access Control: user `dashboard@pbs`, API token `dash`. Permissions for user + token: **DatastoreAudit** on `/datastore`, plus **Audit** on `/` with *Propagate* off (only needed to list PBS package updates) | read-only |
| **Portainer CE** | Users: create a **standard user** `dashboard` and give it access to the environment. Log in as it → My account → Access tokens | ⚠️ CE has no read-only role; the token can do what that user can. Keep it out of the admin team. A standard user only sees stacks shared with it: set each stack's **Access control** to *Restricted* and add the user |
| **Home Assistant** | Settings → People → Users: add non-admin `dashboard` user (local only). Log in as it → Profile → Security → Long-lived access token | non-admin |
| **UniFi Network + Protect** | Settings → Integrations → Create New API Key. One key covers both. | ⚠️ UniFi keys carry the rights of the admin who made them; the dashboard only reads. Keep the key in `.env` only and revoke it there if needed |
| **GitHub** | Settings → Developer settings → Fine-grained tokens. Only select your repos. Repository permissions, all **Read-only**: Metadata, Contents, Actions, Pull requests, Dependabot alerts | read-only |

The token formats go in `.env`:
- Proxmox: `user@realm!tokenid=secret`
- PBS: `user@realm!tokenid:secret`

Store the originals in your password manager.

## Trust the HTTPS certificate (once per device)

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
```
Import `caddy-root.crt` into:
- **Windows:** "Trusted Root Certification Authorities" (`certmgr.msc`)
- **macOS / iOS:** Keychain / Settings → Profile, then on iOS enable it under Settings → General → About → Certificate Trust Settings
- **Android:** Settings → Security → Install certificate

Then delete the local copy. The CA lives in the `caddy_data` volume: back it up, or every device has to trust a new one.

## Pages

| Menu | Shows | Source |
|---|---|---|
| Overview | Health summary, node gauges, services, alerts | all |
| UniFi → Network | Devices, clients | UniFi Network API |
| UniFi → Protect | Cameras, sensors, lights, chimes, batteries | UniFi Protect API |
| UniFi → Drive | NAS status + share and datastore usage | UniFi Network, Proxmox, PBS (Drive has no public API yet) |
| Proxmox | Cluster, nodes, storage, replication | Proxmox VE |
| VMs | VMs and LXC containers with last backup | Proxmox VE + PBS |
| Containers | Docker containers per host | Portainer |
| Backups | Datastores, backup age per guest | PBS |
| GitHub | CI, releases, PRs, Dependabot alerts | GitHub API |
| Home Assistant | Alarm, people, doors/windows/motion | Home Assistant |
| Services | Your links with up/down checks | HTTP checks |
| Notes | Your Markdown docs | `notes/` folder |

The name top-left is `site_name` in `config/config.yaml`.

## Layout, updates and live view

- **Edit layout** (move icon, top right): drag cards within a section. The layout is stored in the `dash_data` Docker volume, so it is shared by all your devices. Back it up with the other volumes if you care about it.
- **Updates** lists what can be updated. Proxmox packages are read from Proxmox's own daily check (every 30 min here), container images are checked hourly through Portainer, the rest on every refresh. Nothing is installed by the dashboard.
- **Cameras**: click a snapshot for a near-live view (about one picture every 2 seconds). Real video would need a stream converter such as go2rtc and RTSPS enabled in Protect.

## Notes

Put Markdown files in `notes/` (subfolders allowed, up to 2 levels), or use **+ New note**, **Edit** and **Delete** on the Notes page. Notes have full-text search, a Markdown preview, and relative links between notes (`runbooks/updates.md`) work. Raw HTML in Markdown is not rendered.

The app runs as user `10001`, so give it write access to the folder once (otherwise Notes stays read-only):
```bash
sudo chown -R 10001:10001 /opt/homelab-dashboard/notes
```
Afterwards edit notes in the dashboard, or on the server with `sudo nano`. Back up `notes/` with the rest.

## Update

```bash
cd /opt/homelab-dashboard
git pull
docker compose up -d --build
docker image prune -f
```
**Rollback:** `git log --oneline` → `git checkout <previous-commit>` → `docker compose up -d --build`.

## Backup

Back up `.env`, `config/`, `notes/` and the `caddy_data` volume:
```bash
docker run --rm -v homelab-dashboard_caddy_data:/d -v "$PWD":/b alpine tar czf /b/caddy_data.tgz -C /d .
```
The code itself is in git.

## Configuration reference

See [`config/config.example.yaml`](config/config.example.yaml) and [`.env.example`](.env.example). Leave out any section you don't use and that page shows "not connected". Alerts are worked out from:
- unreachable sources
- quorum, node and HA state
- failing replication jobs and failed tasks in the last 24 h
- storage above 85 %
- backups older than `max_backup_age_hours`
- restarting or unhealthy containers
- offline UniFi devices
- services that are down

## Develop

```bash
pip install -r requirements-dev.txt
ruff check .          # lint
pytest -q             # smoke tests (demo mode)

# run locally with sample data on http://127.0.0.1:8000
DASH_DEMO=true DASH_COOKIE_SECURE=false DASH_USERNAME=dev \
DASH_PASSWORD_HASH="$(python -c 'from argon2 import PasswordHasher;print(PasswordHasher().hash("dev-password-123"))')" \
DASH_CONFIG=config/config.example.yaml DASH_NOTES_DIR=notes uvicorn app.main:app --reload
```

CI runs lint, tests, a JavaScript syntax check, compose validation and a Docker build with a start-up check on every push and pull request.

## Project files

- [CHANGELOG.md](CHANGELOG.md): release history
- [SECURITY.md](SECURITY.md): how to report a vulnerability
- [LICENSE](LICENSE): MIT
