# Security policy

## Supported versions

Only the latest release receives fixes.

| Version | Supported |
|---|---|
| 1.x | ✅ |

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: **Security** tab → **Report a vulnerability**.
Include the version, what you found, and steps to reproduce. You should get a reply within 7 days.

## Scope and design

This dashboard is meant for a private network (LAN or VPN). It is **not designed to be exposed to the internet**; don't port-forward it or put it behind a public tunnel.

Security measures and how secrets are kept out of the repository are described in the README under "Security model".

## Never commit

`.env`, `config/config.yaml`, `notes/`, API tokens, password hashes, TOTP secrets, certificates or the Caddy data volume. All of these are already in `.gitignore`.
