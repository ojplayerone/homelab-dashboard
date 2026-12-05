# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-05

### Added
- Dashboard pages: Overview, Proxmox, Backups, Containers, Network, Home, Services, Notes.
- Read-only connectors for Proxmox VE, Proxmox Backup Server, Portainer CE (multiple instances), UniFi Network Integration API, Home Assistant and Pulse.
- Service up/down checks with response times.
- Alert list built from all sources (quorum, HA state, replication, failed tasks, storage usage, backup age, containers, UniFi devices, services, Pulse).
- Markdown notes with full-text search and links between notes (raw HTML disabled).
- Login with argon2 password hash, optional TOTP 2FA, server-side sessions and per-IP lockout.
- HTTPS-only deployment with Caddy (`tls internal`), network allow-list and HSTS.
- Strict Content-Security-Policy, no external assets, hardened containers (read-only, non-root app, dropped capabilities).
- Light and dark theme.
- Demo mode with generic sample data.
- Dependabot for pip, Docker and GitHub Actions; CI with lint, tests and Docker build.

[Unreleased]: https://github.com/ojplayerone/homelab-dashboard/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/ojplayerone/homelab-dashboard/releases/tag/v1.0.0
