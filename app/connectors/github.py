"""GitHub (fine-grained token, read-only). Shows CI, releases, open PRs and Dependabot alerts per repo.
Fetched less often than the other sources (default every 5 minutes) to stay far from rate limits."""

from __future__ import annotations

import asyncio

from .base import ConnectorError, client, get_json, require

API = "https://api.github.com"


async def _repo(c, full: str) -> dict:
    meta = await get_json(c, f"/repos/{full}")
    branch = meta.get("default_branch") or "main"

    async def opt(path: str, **params):
        try:
            return await get_json(c, path, **params)
        except ConnectorError:
            return None

    release, runs, pulls, alerts = await asyncio.gather(
        opt(f"/repos/{full}/releases/latest"),
        opt(f"/repos/{full}/actions/runs", per_page=1, branch=branch, exclude_pull_requests="true"),
        opt(f"/repos/{full}/pulls", state="open", per_page=50),
        opt(f"/repos/{full}/dependabot/alerts", state="open", per_page=100),
    )
    run_list = (runs or {}).get("workflow_runs") if isinstance(runs, dict) else None
    run = run_list[0] if run_list else None  # repos without Actions return an empty list
    return {
        "name": meta.get("name"),
        "full_name": full,
        "url": meta.get("html_url"),
        "description": meta.get("description") or "",
        "private": bool(meta.get("private")),
        "language": meta.get("language"),
        "stars": meta.get("stargazers_count", 0),
        "pushed_at": meta.get("pushed_at"),
        "release": {"tag": release.get("tag_name"), "url": release.get("html_url"),
                    "published": release.get("published_at")} if isinstance(release, dict) else None,
        "ci": {"status": run.get("status"), "conclusion": run.get("conclusion"), "url": run.get("html_url"),
               "name": run.get("name"), "when": run.get("updated_at")} if isinstance(run, dict) else None,
        "open_prs": len(pulls) if isinstance(pulls, list) else None,
        "dependency_prs": [{"title": p.get("title"), "url": p.get("html_url"), "number": p.get("number")}
                           for p in (pulls or []) if isinstance(pulls, list)
                           and "dependabot" in str((p.get("user") or {}).get("login", ""))],
        "dependabot_alerts": len(alerts) if isinstance(alerts, list) else None,
    }


async def fetch(cfg: dict) -> dict:
    require(cfg, "token")
    headers = {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28"}
    async with client(API, headers, True) as c:
        repos = cfg.get("repos") or []
        if not repos:
            mine = await get_json(c, "/user/repos", per_page=100, affiliation="owner", sort="pushed")
            repos = [r["full_name"] for r in mine if not r.get("fork")]
        results = await asyncio.gather(*(_repo(c, r) for r in repos), return_exceptions=True)
    out = []
    for full, res in zip(repos, results, strict=True):
        if isinstance(res, Exception):
            out.append({"name": full.split("/")[-1], "full_name": full, "url": f"https://github.com/{full}",
                        "error": str(res) if isinstance(res, ConnectorError) else type(res).__name__})
        else:
            out.append(res)
    return {"repos": out}
