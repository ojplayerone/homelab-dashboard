from __future__ import annotations

import httpx

TIMEOUT = httpx.Timeout(8.0, connect=4.0)


class ConnectorError(Exception):
    """Error safe to show in the UI (never contains tokens or headers)."""


def client(base_url: str, headers: dict[str, str] | None = None, verify_tls: bool = True) -> httpx.AsyncClient:
    if not base_url:
        raise ConnectorError("url not configured")
    return httpx.AsyncClient(
        base_url=base_url.rstrip("/"),
        headers=headers or {},
        verify=verify_tls,
        timeout=TIMEOUT,
        follow_redirects=False,
    )


async def get_json(c: httpx.AsyncClient, path: str, **params) -> object:
    try:
        r = await c.get(path, params=params or None)
    except httpx.TimeoutException:
        raise ConnectorError(f"timeout calling {path}") from None
    except httpx.ConnectError:
        raise ConnectorError("connection refused or host unreachable") from None
    except httpx.HTTPError as exc:
        raise ConnectorError(f"{type(exc).__name__} calling {path}") from None
    if r.status_code in (401, 403):
        raise ConnectorError(f"HTTP {r.status_code} on {path}: check the token and its permissions")
    if 300 <= r.status_code < 400:
        # Redirects are not followed (tokens must never be sent to another place). A moved
        # resource, e.g. a renamed GitHub repository, has to be updated in config.yaml.
        raise ConnectorError(f"HTTP {r.status_code} on {path}: moved, update the name or URL in config.yaml")
    if r.status_code >= 400:
        raise ConnectorError(f"HTTP {r.status_code} on {path}")
    try:
        return r.json()
    except ValueError:
        raise ConnectorError(f"non-JSON response from {path}") from None


def require(cfg: dict, *keys: str) -> None:
    missing = [k for k in keys if not cfg.get(k)]
    if missing:
        raise ConnectorError("missing setting(s): " + ", ".join(missing))
