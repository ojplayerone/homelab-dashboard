import { icon, hasIcon } from "./icons.js";
import { signOutReason, startIdleWatch } from "./idle.js";

/* ============================================================ helpers */
const $ = (id) => document.getElementById(id);

// h("div", {class: "x", text: "hi", onclick: fn, style: {width: "4px"}}, child, ...) — never uses innerHTML.
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const frac = (a, b) => (b ? Math.min(1, a / b) : 0);
const lvl = (f, warn = 0.75, crit = 0.9) => (f >= crit ? "crit" : f >= warn ? "warn" : "");

function bytes(n) {
  if (!n && n !== 0) return "–";
  const u = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}
function dur(s) {
  if (!s) return "–";
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${hr}h` : hr ? `${hr}h ${m}m` : `${m}m`;
}
function ago(ts) {
  if (!ts) return "never";
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
const stateClass = (st) => {
  const s = String(st || "").toLowerCase();
  if (["running", "online", "started", "up", "ok", "available", "home", "disarmed", "active"].includes(s)) return "ok";
  if (["stopped", "exited", "offline", "down", "error", "fence", "dead", "armed_away", "armed_home", "triggered"].includes(s)) return "crit";
  if (!s || s === "unchecked" || s === "not_home") return "off";
  return "warn";
};
const pill = (text, cls) => h("span", { class: `pill ${cls ?? stateClass(text)}`, text: String(text ?? "–").replace(/_/g, " ") });

/* ============================================================ state */
const VIEWS = [
  { id: "overview", label: "Overview", icon: "overview", group: "Dashboard" },
  { id: "network", label: "Network", icon: "network", group: "Infrastructure", parent: "unifi", src: ["unifi"] },
  { id: "protect", label: "Protect", icon: "camera", group: "Infrastructure", parent: "unifi", src: ["protect"] },
  { id: "drive", label: "Drive", icon: "hdd", group: "Infrastructure", parent: "unifi", src: [] },
  { id: "compute", label: "Proxmox", icon: "server", group: "Infrastructure", src: ["proxmox"] },
  { id: "vms", label: "VMs", icon: "monitor", group: "Infrastructure", src: [] },
  { id: "containers", label: "Containers", icon: "box", group: "Infrastructure", src: ["portainer", "docker"] },
  { id: "backups", label: "Backups", icon: "archive", group: "Infrastructure", src: ["pbs"] },
  { id: "github", label: "GitHub", icon: "branch", group: "Repo", src: ["github"] },
  { id: "home", label: "Home Assistant", icon: "home", group: "Automation", src: ["homeassistant"] },
  { id: "services", label: "Services", icon: "globe", group: "Shortcuts", src: ["services"] },
  { id: "notes", label: "Notes", icon: "book", group: "Shortcuts" },
  { id: "alerts", label: "Alerts", icon: "bell", group: "_alerts" },
  { id: "updates", label: "Updates", icon: "download", group: "_alerts" },
];
// Where each alert source lives, so an alert can link to its page.
const SOURCE_VIEW = { pve_updates: "updates", portainer_updates: "updates", proxmox: "compute", pbs: "backups", portainer: "containers", docker: "containers", unifi: "network",
  protect: "protect", github: "github", homeassistant: "home", services: "services" };
const PARENTS = { unifi: { label: "UniFi", icon: "wifi" } };
const state = {
  data: null, view: "overview", lastOk: 0, loading: false,
  q: { guests: "", containers: "", notes: "", clients: "" }, showStopped: true,
  history: {}, note: null, notes: null, guestType: "all", layout: {}, editing: false,
  open: (() => { try { return JSON.parse(localStorage.getItem("hd-nav") || "{}"); } catch (e) { return {}; } })(),
};

/* ============================================================ chrome */
function buildChrome() {
  $("brand-mark").append(icon("logo"));
  $("avatar").addEventListener("click", toggleProfile);
  $("refresh-btn").append(icon("refresh"));
  $("edit-btn").append(icon("move"));
  $("edit-btn").addEventListener("click", () => setEditing(!state.editing));
  $("logout-btn").append(icon("logout"));
  setThemeIcon();
  $("theme-btn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("hd-theme", next); } catch (e) { /* ignore */ }
    setThemeIcon();
  });
  $("refresh-btn").addEventListener("click", () => load(true));
  $("logout-btn").addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST", headers: { "X-Requested-With": "homelab-dashboard" } });
    location.replace("/login");
  });
  window.addEventListener("hashchange", route);
}

/* ============================================================ profile */
const LOGO_NAMES = { auto: "Auto", "unifi-proxmox": "UniFi × Proxmox", classic: "Classic", emerald: "Emerald", aurora: "Aurora",
  sunset: "Sunset", berry: "Berry", midnight: "Midnight" };

function applyLogo(logo) {
  if (!logo) return;
  document.documentElement.setAttribute("data-logo", logo);
  try { localStorage.setItem("hd-logo", logo); } catch (e) { /* ignore */ }
}

function closeProfile() {
  document.querySelector(".profile-pop")?.remove();
  document.removeEventListener("keydown", profileKeys);
  document.removeEventListener("pointerdown", profileOutside, true);
}
function profileKeys(e) { if (e.key === "Escape") closeProfile(); }
function profileOutside(e) {
  const pop = document.querySelector(".profile-pop");
  if (pop && !pop.contains(e.target) && e.target !== $("avatar")) closeProfile();
}

async function toggleProfile() {
  if (document.querySelector(".profile-pop")) { closeProfile(); return; }
  const r = await fetch("/api/profile", { credentials: "same-origin" });
  if (r.status === 401) { location.replace(`/login?reason=${signOutReason()}`); return; }
  if (!r.ok) return;
  const p = await r.json();
  const startLogo = p.logo;
  let logo = p.logo;
  const nameIn = h("input", { type: "text", id: "profile-name", maxlength: "40", value: p.name || "", placeholder: "e.g. Oj", autocomplete: "off" });
  const msg = h("span", { class: "msg" });
  const opts = p.logos.map((id) => {
    const b = h("button", { type: "button", class: `logo-opt ${id === logo ? "on" : ""}`, title: id === "auto" ? "Aurora in light theme, Midnight in dark theme" : (LOGO_NAMES[id] || id), "data-logo": id },
      h("span", { class: "brand-mark" }, icon("logo")), h("span", { text: LOGO_NAMES[id] || id }));
    b.addEventListener("click", () => {
      logo = id;
      document.documentElement.setAttribute("data-logo", id); // live preview
      opts.forEach((o) => o.classList.toggle("on", o === b));
    });
    return b;
  });
  const cancel = h("button", { type: "button", class: "btn small ghost", text: "Cancel" });
  cancel.addEventListener("click", () => { document.documentElement.setAttribute("data-logo", startLogo); closeProfile(); });
  const save = h("button", { type: "button", class: "btn small", text: "Save" });
  save.addEventListener("click", async () => {
    save.disabled = true;
    msg.textContent = "";
    try {
      const res = await fetch("/api/profile", { method: "POST", credentials: "same-origin", headers: jsonHeaders,
        body: JSON.stringify({ name: nameIn.value.trim(), logo }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { msg.textContent = body.detail || "Could not save."; return; }
      applyLogo(body.logo);
      if (state.data) { state.data.user = body.name; state.data.logo = body.logo; }
      $("avatar").textContent = (body.name || "·").slice(0, 1).toUpperCase();
      closeProfile();
      render();
    } catch (e) {
      msg.textContent = "Cannot reach the server.";
    } finally {
      save.disabled = false;
    }
  });
  const pop = h("div", { class: "profile-pop", role: "dialog", "aria-label": "Profile" },
    h("h3", { text: "Profile" }),
    h("p", { class: "hint", text: "Shown in the greeting and the avatar. Saved on the server, so every device sees the same." }),
    h("label", { for: "profile-name", text: "Name" }), nameIn,
    h("label", { text: "Logo colours" }), h("div", { class: "logo-grid" }, ...opts),
    h("div", { class: "row-actions" }, msg, cancel, save));
  document.body.append(pop);
  nameIn.focus();
  nameIn.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
  document.addEventListener("keydown", profileKeys);
  document.addEventListener("pointerdown", profileOutside, true);
}

function setThemeIcon() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  $("theme-btn").replaceChildren(icon(dark ? "sun" : "moon"));
}

function renderNav() {
  const alerts = state.data?.alerts || [];
  const nav = $("nav");
  nav.replaceChildren();
  let group = null;
  const shownParents = new Set();
  const badge = (list) => {
    if (!list.length) return null;
    const crit = list.some((a) => a.level === "critical");
    return h("span", { class: `count ${crit ? "" : "warn"}`, text: list.length });
  };
  const mineOf = (v) => (v.id === "alerts" ? alerts : alerts.filter((a) => (v.src || []).includes(a.source)));
  for (const v of VIEWS) {
    if (v.id === "updates") {
      const ups = state.data?.updates || [];
      nav.append(h("a", { href: "#updates", class: `nav-alerts nav-updates ${ups.length ? "has" : "clear"} ${state.view === "updates" ? "active" : ""}`,
        title: ups.length ? `${ups.length} update${ups.length === 1 ? "" : "s"} available` : "Everything up to date" },
        icon("download"), h("span", { text: "Updates" }),
        ups.length ? h("span", { class: "alert-count", text: ups.length > 99 ? "99+" : ups.length }) : h("span", { class: "alert-ok", text: "0" })));
      continue;
    }
    if (v.id === "alerts") {
      const crit = alerts.some((a) => a.level === "critical");
      const tone = !alerts.length ? "clear" : crit ? "crit" : "warn";
      nav.append(h("div", { class: "nav-sep" }));
      nav.append(h("a", { href: "#alerts", class: `nav-alerts ${tone} ${state.view === "alerts" ? "active" : ""}`,
        title: alerts.length ? `${alerts.length} open alert${alerts.length === 1 ? "" : "s"}` : "No alerts" },
        icon(crit ? "octagon" : alerts.length ? "alert" : "bell"), h("span", { text: "Alerts" }),
        alerts.length ? h("span", { class: "alert-count", text: alerts.length > 99 ? "99+" : alerts.length }) : h("span", { class: "alert-ok", text: "0" })));
      continue;
    }
    if (v.group !== group) { group = v.group; nav.append(h("div", { class: "nav-label", text: group })); }
    if (v.parent && !shownParents.has(v.parent)) {
      shownParents.add(v.parent);
      const p = PARENTS[v.parent];
      const kids = VIEWS.filter((x) => x.parent === v.parent);
      const isOpen = state.open[v.parent] !== false || kids.some((k) => k.id === state.view);
      const childActive = kids.some((k) => k.id === state.view);
      nav.append(h("button", {
        class: `nav-parent ${isOpen ? "open" : ""} ${childActive ? "has-active" : ""}`, type: "button",
        "aria-expanded": isOpen ? "true" : "false",
        onclick: () => {
          state.open[v.parent] = !isOpen;
          try { localStorage.setItem("hd-nav", JSON.stringify(state.open)); } catch (e) { /* ignore */ }
          renderNav();
        },
      }, icon(p.icon), h("span", { text: p.label }), isOpen ? null : badge(kids.flatMap(mineOf)), icon("chevron", "chev")));
    }
    if (v.parent && !(state.open[v.parent] !== false || VIEWS.some((k) => k.parent === v.parent && k.id === state.view))) continue;
    nav.append(h("a", { href: `#${v.id}`, class: `${state.view === v.id ? "active" : ""} ${v.parent ? "sub" : ""}` },
      icon(v.icon), h("span", { text: v.label }), badge(mineOf(v))));
  }
}

function tickUpdated() {
  const el = $("updated");
  if (!state.lastOk) return;
  const stale = Date.now() / 1000 - state.lastOk > (state.data?.refresh || 30) * 3;
  el.replaceChildren(h("span", { class: `pulse-dot ${stale ? "stale" : ""}` }),
    h("span", { class: "txt", text: `Updated ${ago(state.lastOk)}` }));
}

/* ============================================================ data */
async function load(force = false) {
  if (state.loading) return;
  state.loading = true;
  $("refresh-btn").classList.add("spin");
  try {
    const r = await fetch(`/api/data${force ? "?force=true" : ""}`, { credentials: "same-origin" });
    if (r.status === 401) { location.replace(`/login?reason=${signOutReason()}`); return; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    state.data = await r.json();
    state.lastOk = state.data.generated;
    recordHistory();
    $("site-name").textContent = state.data.site;
    $("crumb").textContent = state.data.site;
    document.title = state.data.site;
    $("avatar").textContent = (state.data.user || "·").slice(0, 1).toUpperCase();
    applyLogo(state.data.logo);
    $("sidebar-foot").textContent = `Labsight v${state.data.version} · refresh ${state.data.refresh}s`;
    renderNav();
    if (state.view !== "notes" || !state.notes) render();
  } catch (e) {
    $("updated").replaceChildren(h("span", { class: "pulse-dot stale" }), h("span", { class: "txt", text: "Connection problem" }));
  } finally {
    state.loading = false;
    $("refresh-btn").classList.remove("spin");
    tickUpdated();
  }
}

function recordHistory() {
  const px = src("proxmox");
  for (const n of px?.nodes || []) {
    const arr = (state.history[n.name] ||= []);
    arr.push(n.cpu || 0);
    if (arr.length > 40) arr.shift();
  }
}

const src = (name) => state.data?.sources?.[name]?.data || null;

function banner(name, label) {
  const s = state.data?.sources?.[name];
  if (!s) {
    return h("div", { class: "banner info" }, icon("link"),
      h("span", {}, `${label} is not connected yet. Add a `, h("code", { text: `${name}:` }), " section to config.yaml."));
  }
  if (!s.ok) {
    return h("div", { class: "banner crit" }, icon("octagon"),
      h("span", { text: `${label}: ${s.error}${s.data ? ` — showing data from ${ago(s.fetched)}` : ""}` }));
  }
  return null;
}

/* ============================================================ widgets */
function ring(f, label, valueText) {
  const r = 34, c = 2 * Math.PI * r;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 84 84");
  const mk = (cls, off) => {
    const ci = document.createElementNS(NS, "circle");
    ci.setAttribute("cx", 42); ci.setAttribute("cy", 42); ci.setAttribute("r", r);
    ci.setAttribute("class", cls);
    if (off !== undefined) { ci.setAttribute("stroke-dasharray", c); ci.setAttribute("stroke-dashoffset", off); }
    return ci;
  };
  svg.append(mk("trk"), mk(`val ${lvl(f)}`, c * (1 - Math.min(1, f))));
  return h("div", { class: "ring" }, svg, h("div", { class: "ring-label" }, h("b", { text: valueText ?? pct(f) }), h("span", { text: label })));
}

function meter(f, text, warn, crit) {
  return h("div", { class: "meter" },
    h("div", { class: "meter-track" }, h("div", { class: `meter-fill ${lvl(f, warn, crit)}`, style: { width: pct(f) } })),
    h("span", { class: "meter-val", text: text ?? pct(f) }));
}

function spark(values) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "spark");
  svg.setAttribute("viewBox", "0 0 200 38");
  svg.setAttribute("preserveAspectRatio", "none");
  if (values.length < 2) return svg;
  const max = Math.max(0.25, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 200, 36 - (v / max) * 32]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = document.createElementNS(NS, "path");
  area.setAttribute("class", "area"); area.setAttribute("d", `${d} L200,38 L0,38 Z`);
  const line = document.createElementNS(NS, "path");
  line.setAttribute("class", "line"); line.setAttribute("d", d);
  svg.append(area, line);
  return svg;
}

function kpi({ ico, tone = "", label, value, unit, foot, go }) {
  return h("div", { class: `card kpi ${go ? "link clickable" : ""}`, "data-key": label,
    onclick: go ? () => { if (!state.editing) location.hash = go; } : null },
    h("div", { class: "kpi-top" }, h("div", { class: `kpi-ico ${tone}` }, icon(ico)), label),
    h("div", { class: "kpi-val" }, value, unit ? h("small", { text: ` ${unit}` }) : null),
    h("div", { class: "kpi-foot", text: foot || "" }));
}

/* ---------- movable cards: layout saved on the server so it follows you between devices */
const keyed = (el, key) => { if (el) el.dataset.key = String(key); return el; };
function sortGrid(id, grid) {
  grid.dataset.sort = id;
  grid.classList.add("sortable");
  const order = state.layout[id];
  if (Array.isArray(order) && order.length) {
    const pos = new Map(order.map((k, i) => [k, i]));
    const kids = [...grid.children];
    kids.sort((a, b) => (pos.has(a.dataset.key) ? pos.get(a.dataset.key) : 1e6 + kids.indexOf(a))
      - (pos.has(b.dataset.key) ? pos.get(b.dataset.key) : 1e6 + kids.indexOf(b)));
    grid.append(...kids);
  }
  return grid;
}
async function saveLayout(id, order) {
  if (order.length) state.layout[id] = order; else delete state.layout[id];
  try {
    await fetch("/api/layout", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "homelab-dashboard" },
      body: JSON.stringify({ id, order }) });
  } catch (e) { /* keeps working locally */ }
}
let drag = null;
document.addEventListener("pointerdown", (e) => {
  if (!document.body.classList.contains("editing") || e.button !== 0) return;
  const card = e.target.closest(".sortable > [data-key]");
  if (!card || e.target.closest("input, button, select, textarea")) return;
  e.preventDefault();
  drag = { card, grid: card.parentElement, moved: false };
  card.classList.add("dragging");
  card.setPointerCapture?.(e.pointerId);
});
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const under = document.elementFromPoint(e.clientX, e.clientY)?.closest(".sortable > [data-key]");
  if (!under || under === drag.card || under.parentElement !== drag.grid) return;
  const r = under.getBoundingClientRect();
  const sameRow = e.clientY > r.top && e.clientY < r.bottom;
  const after = sameRow ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
  under.parentElement.insertBefore(drag.card, after ? under.nextSibling : under);
  drag.moved = true;
});
document.addEventListener("pointerup", () => {
  if (!drag) return;
  drag.card.classList.remove("dragging");
  if (drag.moved) saveLayout(drag.grid.dataset.sort, [...drag.grid.children].map((c) => c.dataset.key).filter(Boolean));
  drag = null;
});
document.addEventListener("click", (e) => {
  if (document.body.classList.contains("editing") && e.target.closest(".sortable a, .sortable img")) e.preventDefault();
}, true);
function setEditing(on) {
  state.editing = on;
  document.body.classList.toggle("editing", on);
  $("edit-btn").classList.toggle("on", on);
  $("edit-btn").title = on ? "Done editing" : "Edit layout";
  render();
}

// Tiles in even rows: e.g. 8 tiles -> 4 + 4 instead of 7 + 1.
const TILE_MIN = 170;
function kpiRow(...tiles) {
  const list = tiles.flat(Infinity).filter(Boolean);
  const el = h("div", { class: "grid g-kpi balanced", "data-n": list.length }, list);
  sortGrid(`${state.view}:tiles`, el);
  balance(el);
  return el;
}
function balance(el) {
  const n = Number(el.dataset.n) || 1;
  const width = ($("content")?.clientWidth || window.innerWidth) - 56;
  const maxCols = Math.max(1, Math.floor((width + 16) / (TILE_MIN + 16)));
  const rows = Math.ceil(n / maxCols);
  // At least 4 columns (when they fit), so 2-3 tiles don't stretch across the whole page.
  const cols = Math.max(Math.ceil(n / rows), Math.min(maxCols, 4));
  el.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
}
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => document.querySelectorAll(".g-kpi.balanced").forEach(balance), 120);
});
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function section(title, tag, ...kids) {
  return h("div", { class: "section" },
    h("div", { class: "section-head" }, h("h2", { text: title }), tag ? h("span", { class: "tag", text: tag }) : null, h("span", { class: "spacer" })),
    ...kids);
}

function table(cols, rows, empty = "Nothing to show") {
  if (!rows.length) return h("div", { class: "empty" }, h("span", { text: empty }));
  return h("div", { class: "table-wrap" }, h("table", {},
    h("thead", {}, h("tr", {}, cols.map((c) => h("th", { text: c })))),
    h("tbody", {}, rows.map((r) => h("tr", {}, r.map((cell) => (cell instanceof Node && cell.tagName === "TD") ? cell : h("td", {}, cell)))))));
}

function searchBox(key, placeholder) {
  const input = h("input", { id: `search-${key}`, placeholder, value: state.q[key], type: "search", autocomplete: "off" });
  input.addEventListener("input", () => { state.q[key] = input.value; key === "notes" ? loadNotes() : render(); });
  return h("label", { class: "search" }, icon("search"), input);
}

function alertList(alerts, limit = 50) {
  if (!alerts.length) {
    return h("div", { class: "empty" }, h("div", { class: "big" }, icon("shieldcheck")),
      h("b", { text: "All clear" }), h("span", { class: "tiny", text: "No warnings from any source." }));
  }
  return h("div", { class: "alerts" }, alerts.slice(0, limit).map((a) =>
    h("div", { class: `alert ${a.level}` },
      h("div", { class: "ico" }, icon(a.level === "critical" ? "octagon" : "alert")),
      h("div", {}, h("div", { class: "src", text: a.source }), h("div", { class: "txt", text: a.text })))));
}

function nodeCard(n, guests) {
  const online = n.status === "online";
  const mine = guests.filter((g) => g.node === n.name);
  return h("div", { class: "card" },
    h("div", { class: "node-head" }, h("span", { class: `dot ${online ? "ok" : "crit"}` }),
      h("span", { class: "name", text: n.name }), h("span", { class: "right" }, pill(n.status))),
    h("div", { class: "node-body" },
      h("div", { class: "rings" }, ring(n.cpu, "CPU"), ring(frac(n.mem, n.maxmem), "RAM")),
      h("div", { class: "spark-wrap" }, h("div", { class: "tiny muted", text: "CPU trend" }), spark(state.history[n.name] || []))),
    h("div", { class: "node-stats mt" },
      h("div", { class: "kv" }, h("span", { text: "Memory" }), h("b", { text: `${bytes(n.mem)} of ${bytes(n.maxmem)}` })),
      h("div", { class: "kv" }, h("span", { text: "Guests" }), h("b", { text: `${mine.filter((g) => g.status === "running").length} running` })),
      h("div", { class: "kv" }, h("span", { text: "Uptime" }), h("b", { text: dur(n.uptime) }))));
}

/* ============================================================ views */
const VIEW_FN = {};

VIEW_FN.overview = () => {
  const d = state.data, px = src("proxmox"), pb = src("pbs"), pt = src("portainer"), uf = src("unifi"), ha = src("homeassistant"), sv = src("services");
  const crit = d.alerts.filter((a) => a.level === "critical").length, warn = d.alerts.length - crit;
  const healthCls = crit ? "crit" : warn ? "warn" : "ok";
  const healthTxt = crit ? `${crit} critical, ${warn} warning${warn === 1 ? "" : "s"}` : warn ? `${warn} warning${warn === 1 ? "" : "s"}` : "All systems operational";

  const tiles = [];
  if (px) {
    const on = px.nodes.filter((n) => n.status === "online").length;
    const run = px.guests.filter((g) => g.status === "running").length;
    tiles.push(kpi({ ico: "server", label: "Nodes", value: `${on}`, unit: `/ ${px.nodes.length}`, tone: on === px.nodes.length ? "" : "crit",
      foot: px.cluster.quorate ? `Cluster ${px.cluster.name || ""} quorate` : "No quorum!", go: "compute" }));
    tiles.push(kpi({ ico: "layers", tone: "teal", label: "Guests", value: `${run}`, unit: `/ ${px.guests.length}`,
      foot: `${px.ha.filter((x) => x.state === "started").length} HA started`, go: "compute" }));
  }
  const pr = src("protect");
  if (pr) {
    const cams = pr.devices.filter((x) => x.kind === "Camera");
    const on = cams.filter((x) => x.state === "online").length;
    tiles.push(kpi({ ico: "camera", tone: on === cams.length ? "teal" : "crit", label: "Cameras", value: `${on}`, unit: `/ ${cams.length}`,
      foot: `${plural(pr.devices.filter((x) => x.kind === "Sensor" && x.open).length, "sensor", "sensors")} open`, go: "protect" }));
  }
  if (pt) {
    const all = pt.instances.flatMap((i) => i.hosts.flatMap((x) => x.containers));
    tiles.push(kpi({ ico: "box", label: "Containers", value: `${all.filter((c) => c.state === "running").length}`, unit: `/ ${all.length}`,
      foot: `${pt.instances.length} Portainer host${pt.instances.length === 1 ? "" : "s"}`, go: "containers" }));
  }
  if (uf) {
    const on = uf.devices.filter((x) => x.state === "ONLINE").length;
    tiles.push(kpi({ ico: "network", tone: on === uf.devices.length ? "teal" : "warn", label: "UniFi devices", value: `${on}`, unit: `/ ${uf.devices.length}`,
      foot: `${uf.clients} clients connected`, go: "network" }));
  }
  if (pb) {
    const oldest = pb.backups.reduce((m, b) => Math.min(m, b.last || 0), Infinity);
    const ds = pb.datastores[0];
    const age = oldest === Infinity ? null : (Date.now() / 1000 - oldest) / 3600;
    tiles.push(kpi({ ico: "archive", tone: age !== null && age > 26 ? "warn" : "ok", label: "Backups",
      value: age === null ? "–" : `${Math.round(age)}`, unit: age === null ? "" : "h oldest",
      foot: ds ? `${pb.backups.length} guests · ${ds.store} ${pct(frac(ds.used, ds.total))} used` : "", go: "backups" }));
  }
  const gh = src("github");
  if (gh) {
    const withCi = gh.repos.filter((r) => r.ci);
    const ok = withCi.filter((r) => r.ci.conclusion === "success").length;
    tiles.push(kpi({ ico: "branch", tone: ok === withCi.length ? "ok" : "warn", label: "GitHub CI", value: `${ok}`, unit: `/ ${withCi.length}`,
      foot: `${gh.repos.reduce((s, r) => s + (r.open_prs || 0), 0)} open PR${gh.repos.reduce((s, r) => s + (r.open_prs || 0), 0) === 1 ? "" : "s"}`, go: "github" }));
  }
  if (ha) {
    const alarm = ha.entities.find((e) => e.entity_id.startsWith("alarm_control_panel."));
    const people = ha.entities.filter((e) => e.entity_id.startsWith("person."));
    tiles.push(kpi({ ico: alarm && alarm.state.startsWith("armed") ? "lock" : "home", tone: alarm && alarm.state.startsWith("armed") ? "crit" : "ok",
      label: "Home", value: alarm ? alarm.state.replace(/_/g, " ") : `${ha.entity_count}`, unit: alarm ? "" : "entities",
      foot: people.length ? `${people.filter((p) => p.state === "home").length} of ${plural(people.length, "person", "people")} home` : `HA ${ha.version}`, go: "home" }));
  }

  const cluster = px
    ? section("Cluster", `${px.cluster.name || ""} · ${px.nodes.length} nodes`, sortGrid("overview:nodes", h("div", { class: "grid g-3" }, px.nodes.map((n) => keyed(nodeCard(n, px.guests), n.name)))))
    : h("div", { class: "section" }, banner("proxmox", "Proxmox"));
  const services = sv
    ? h("div", {}, h("div", { class: "section-head" }, h("h2", { text: "Services" }), h("span", { class: "tag", text: `${sv.services.filter((x) => x.state === "up").length}/${sv.services.length} up` })),
      sortGrid("overview:services", h("div", { class: "grid g-cards" }, sv.services.map((s) => keyed(svcTile(s), s.name)))))
    : h("div", {}, banner("services", "Service checks"));
  const name = d.user || "";

  return [
    h("div", { class: "hero" },
      h("div", {}, h("h2", { text: name ? `Welcome back, ${name}` : "Welcome back" }), h("p", { text: `Here's how ${d.site} is doing right now.` })),
      h("span", { class: "spacer" }),
      h("a", { class: `health ${healthCls}`, href: "#alerts", title: "Open Alerts" }, icon(crit ? "octagon" : warn ? "alert" : "shieldcheck"), healthTxt)),
    kpiRow(tiles),
    cluster,
    h("div", { class: "section" }, services),
  ];
};

VIEW_FN.compute = () => {
  const px = src("proxmox");
  const b = banner("proxmox", "Proxmox");
  if (!px) return [b];
  const cpuUsed = px.nodes.reduce((s, n) => s + n.cpu * n.maxcpu, 0), cpuMax = px.nodes.reduce((s, n) => s + n.maxcpu, 0);
  const memUsed = px.nodes.reduce((s, n) => s + n.mem, 0), memMax = px.nodes.reduce((s, n) => s + n.maxmem, 0);
  const replFail = px.replication.filter((r) => r.fail_count).length;
  const byStore = {};
  for (const s of px.storage) (byStore[s.storage] ||= []).push(s);
  const guestName = Object.fromEntries(px.guests.map((g) => [String(g.vmid), g.name]));

  return [
    b,
    kpiRow(
      kpi({ ico: "shieldcheck", tone: px.cluster.quorate ? "ok" : "crit", label: "Cluster", value: px.cluster.quorate ? "Quorate" : "No quorum", foot: `${px.cluster.name || ""} · config v${px.cluster.version ?? "?"}` }),
      kpi({ ico: "cpu", label: "Cluster CPU", value: pct(frac(cpuUsed, cpuMax)), foot: `${cpuMax} threads total` }),
      kpi({ ico: "layers", tone: "teal", label: "Cluster memory", value: pct(frac(memUsed, memMax)), foot: `${bytes(memUsed)} of ${bytes(memMax)}` }),
      kpi({ ico: "replicate", tone: replFail ? "warn" : "ok", label: "Replication", value: `${px.replication.length - replFail}`, unit: `/ ${px.replication.length} OK`, foot: "jobs across all nodes" }),
      kpi({ ico: "monitor", tone: "teal", label: "Guests", value: `${px.guests.filter((g) => g.status === "running").length}`, unit: `/ ${px.guests.length}`, foot: "running · see VMs", go: "vms" })),
    section("Nodes", null, sortGrid("compute:nodes", h("div", { class: "grid g-3" }, px.nodes.map((n) => keyed(nodeCard(n, px.guests), n.name))))),
    section("Storage", null, sortGrid("compute:storage", h("div", { class: "grid g-3" }, Object.entries(byStore).map(([name, list]) =>
      keyed(h("div", { class: "card" },
        h("div", { class: "card-title" }, icon("disk"), name, h("span", { class: "sub", text: list[0].shared ? "shared" : list[0].plugin || "" })),
        h("div", { class: "stack" }, list.map((s) => h("div", {},
          h("div", { class: "meter-label" }, h("span", { text: s.shared ? "all nodes" : s.node }), h("b", { text: `${bytes(s.disk)} / ${bytes(s.maxdisk)}` })),
          meter(frac(s.disk, s.maxdisk), undefined, 0.75, 0.85))))), name))))),
    section("Replication", replFail ? `${replFail} failing` : "all healthy",
      h("div", { class: "card flush" }, table(["Job", "Guest", "Target", "Last sync", "Status"], px.replication.map((r) => [
        h("span", { class: "mono", text: r.id }), `${r.guest} ${guestName[String(r.guest)] || ""}`, r.target, ago(r.last_sync),
        r.fail_count ? h("span", { title: r.error }, pill(`failed ×${r.fail_count}`, "crit")) : pill("OK", "ok"),
      ]), "No replication jobs"))),
  ];
};

VIEW_FN.backups = () => {
  const pb = src("pbs");
  const b = banner("pbs", "Proxmox Backup Server");
  if (!pb) return [b];
  const names = Object.fromEntries((src("proxmox")?.guests || []).map((g) => [String(g.vmid), g.name]));
  const maxAge = 26 * 3600;
  return [
    b,
    h("div", { class: "grid g-3" }, pb.datastores.map((d) => h("div", { class: "card" },
      h("div", { class: "card-title" }, icon("archive"), d.store, h("span", { class: "sub", text: "datastore" })),
      h("div", { class: "node-body" }, ring(frac(d.used, d.total), "used"),
        h("div", { class: "node-stats" },
          h("div", { class: "kv" }, h("span", { text: "Used" }), h("b", { text: bytes(d.used) })),
          h("div", { class: "kv" }, h("span", { text: "Free" }), h("b", { text: bytes(d.avail) })),
          h("div", { class: "kv" }, h("span", { text: "Total" }), h("b", { text: bytes(d.total) })),
          d.error ? h("div", { class: "kv" }, h("span", { text: "Error" }), h("b", { text: d.error })) : null))))),
    section("Backup groups", `${pb.backups.length} groups`,
      h("div", { class: "card flush" }, table(["Type", "ID", "Guest", "Last backup", "Snapshots", "Status"], pb.backups.map((x) => {
        const age = Date.now() / 1000 - (x.last || 0);
        return [
          h("span", { class: `type-badge ${x.type === "ct" ? "ct" : ""}`, text: (x.type || "").toUpperCase() }),
          h("span", { class: "mono", text: x.id }), names[x.id] || x.comment || h("span", { class: "muted", text: "–" }),
          h("span", { title: x.last ? new Date(x.last * 1000).toLocaleString() : "" }, ago(x.last)),
          h("td", { class: "num", text: x.count }),
          age > maxAge ? pill("overdue", "warn") : pill("OK", "ok"),
        ];
      }), "No backups yet"))),
  ];
};

VIEW_FN.containers = () => {
  const pt = src("portainer");
  const b = banner("portainer", "Portainer");
  if (!pt) return [b];
  const q = state.q.containers.toLowerCase();
  const stoppedToggle = h("input", { type: "checkbox", id: "show-stopped" });
  stoppedToggle.checked = state.showStopped;
  stoppedToggle.addEventListener("change", () => { state.showStopped = stoppedToggle.checked; render(); });
  return [
    b,
    h("div", { class: "toolbar" }, searchBox("containers", "Filter by name, image or stack…"),
      h("label", { class: "toggle" }, stoppedToggle, "Show stopped")),
    pt.instances.map((inst) => {
      let host = "";
      try { host = new URL(inst.url).hostname; } catch (e) { /* ignore */ }
      const all = inst.hosts.flatMap((x) => x.containers);
      const rows = all.filter((c) => (state.showStopped || c.state === "running")
        && (!q || `${c.name} ${c.image} ${c.stack || ""}`.toLowerCase().includes(q)));
      return section(inst.name, `${all.filter((c) => c.state === "running").length}/${all.length} running`,
        inst.error ? h("div", { class: "banner crit" }, icon("octagon"), inst.error) : null,
        h("div", { class: "card flush" }, table(["Container", "Stack", "Image", "State", "Status", "Ports"], rows.map((c) => [
          h("div", { class: "cell-name" }, h("span", { class: `dot ${stateClass(c.state)}` }), c.name),
          c.stack ? h("span", { class: "chip", text: c.stack }) : h("span", { class: "muted", text: "–" }),
          h("span", { class: "mono muted", text: c.image }), pill(c.state), h("span", { class: "muted", text: c.status }),
          h("div", { class: "row" }, c.ports.map((p) => host
            ? h("a", { href: `${p === 443 || p === 8443 || p === 9443 ? "https" : "http"}://${host}:${p}`, target: "_blank", rel: "noopener noreferrer", class: "chip", text: p })
            : h("span", { class: "chip", text: p }))),
        ]), "No containers match")),
        h("div", { class: "tiny muted mt" }, h("a", { href: inst.url, target: "_blank", rel: "noopener noreferrer" }, "Open Portainer ", icon("external"))));
    }),
  ];
};


VIEW_FN.vms = () => {
  const px = src("proxmox");
  const b = banner("proxmox", "Proxmox");
  if (!px) return [b];
  const q = state.q.guests.toLowerCase();
  const lastBackup = {};
  for (const x of src("pbs")?.backups || []) lastBackup[String(x.id)] = x.last;
  const list = px.guests.filter((g) => (state.guestType === "all" || g.type === state.guestType)
    && (!q || `${g.vmid} ${g.name} ${g.node} ${g.status} ${g.type}`.toLowerCase().includes(q)));
  const vms = px.guests.filter((g) => g.type === "VM"), cts = px.guests.filter((g) => g.type === "CT");
  const run = (l) => l.filter((g) => g.status === "running").length;
  const vcpu = px.guests.reduce((s, g) => s + (g.maxcpu || 0), 0);
  const ram = px.guests.reduce((s, g) => s + (g.maxmem || 0), 0);
  const seg = h("div", { class: "seg" }, [["all", "All"], ["VM", "VMs"], ["CT", "Containers (LXC)"]].map(([k, label]) =>
    h("button", { class: state.guestType === k ? "on" : "", type: "button", onclick: () => { state.guestType = k; render(); } }, label)));
  return [
    b,
    kpiRow(
      kpi({ ico: "monitor", label: "Virtual machines", value: `${run(vms)}`, unit: `/ ${vms.length}`, foot: "running" }),
      kpi({ ico: "box", tone: "teal", label: "LXC containers", value: `${run(cts)}`, unit: `/ ${cts.length}`, foot: "running" }),
      kpi({ ico: "cpu", label: "vCPUs assigned", value: `${vcpu}`, foot: `${px.nodes.reduce((s, n) => s + n.maxcpu, 0)} threads in the cluster` }),
      kpi({ ico: "layers", tone: "teal", label: "RAM assigned", value: bytes(ram), foot: `${bytes(px.nodes.reduce((s, n) => s + n.maxmem, 0))} in the cluster` })),
    section("Guests", `${run(px.guests)} of ${px.guests.length} running`,
      h("div", { class: "toolbar" }, searchBox("guests", "Filter by ID, name or node…"), seg),
      h("div", { class: "card flush mt" }, table(["ID", "Name", "Node", "Status", "HA", "CPU", "Memory", "Uptime", "Last backup"], list.map((g) => {
        const lb = lastBackup[String(g.vmid)];
        const old = lb && Date.now() / 1000 - lb > 26 * 3600;
        return [
          h("td", { class: "num mono", text: g.vmid }),
          h("div", { class: "cell-name" }, h("span", { class: `type-badge ${g.type === "CT" ? "ct" : ""}`, text: g.type }), g.name),
          g.node, pill(g.status), g.hastate ? pill(g.hastate) : h("span", { class: "muted", text: "–" }),
          meter(g.cpu), meter(frac(g.mem, g.maxmem), bytes(g.mem)), h("td", { class: "num", text: dur(g.uptime) }),
          lb ? h("span", { class: old ? "pill warn plain" : "muted" , text: ago(lb) }) : h("span", { class: "muted", text: "–" }),
        ];
      }), "No guests match the filter"))),
  ];
};

function batteryBar(pctVal) {
  const cls = pctVal < 20 ? "crit" : pctVal < 40 ? "warn" : "";
  return h("div", { class: "meter" },
    h("div", { class: "meter-track" }, h("div", { class: `meter-fill ${cls}`, style: { width: `${pctVal}%` } })),
    h("span", { class: "meter-val", text: `${pctVal}%` }));
}

function protectIcon(kind, d) {
  if (kind === "Sensor" && d?.env) return "activity";
  return { Camera: "camera", Sensor: "sensor", Light: "bulb", Chime: "bell", Siren: "alert", Viewer: "monitor" }[kind] || "shield";
}

function signalBar(q) {
  if (typeof q !== "number") return null;
  return h("div", { class: "kv-meter" }, h("span", { text: "Signal" }), meter(q / 100, `${q}%`, 2, 2));
}

const DETECT = { alrmSmoke: "smoke alarm", alrmCmonx: "CO alarm", alrmSiren: "siren", alrmBabyCry: "baby cry",
  alrmSpeak: "speech", alrmBark: "dog bark", alrmBurglar: "burglar alarm", alrmCarHorn: "car horn",
  alrmGlassBreak: "glass break", licensePlate: "license plate" };
const detectLabel = (t) => DETECT[t] || String(t).replace(/^alrm/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();

function cameraCard(d) {
  const slot = Math.floor(Date.now() / 30000);
  const img = d.snapshot ? h("img", { class: "snap clickable", alt: `${d.name} snapshot`, loading: "lazy", title: "Open live view",
    src: `/api/protect/snapshot/${encodeURIComponent(d.id)}?t=${slot}` }) : null;
  if (img) img.addEventListener("click", () => openLive(d));
  if (img) img.addEventListener("error", () => img.replaceWith(h("div", { class: "snap empty" }, icon("camera"), "No snapshot")));
  return h("div", { class: "card flush cam" },
    img || h("div", { class: "snap empty" }, icon("camera"), d.state === "online" ? "No snapshot" : "Offline"),
    h("div", { class: "cam-body" },
      h("div", { class: "dev" }, h("div", {}, h("div", { class: "dev-name", text: d.name }), h("div", { class: "dev-meta", text: d.model })),
        h("span", { class: "grow" }), pill(d.state)),
      h("div", { class: "row mt" },
        h("span", { class: "chip", text: `Mic ${d.mic ? "on" : "off"}` }),
        d.hdr ? h("span", { class: "chip", text: `HDR ${d.hdr}` }) : null,
        d.package_cam ? h("span", { class: "chip", text: "Package cam" }) : null,
        d.speaker ? h("span", { class: "chip", text: "Speaker" }) : null),
      d.smart?.length ? h("div", { class: "detect mt" }, h("span", { class: "l", text: "Smart detect" }),
        h("div", { class: "row" }, d.smart.map((t) => h("span", { class: "chip", text: detectLabel(t) })))) : null,
      d.smart_audio?.length ? h("div", { class: "detect" }, h("span", { class: "l", text: "Audio detect" }),
        h("div", { class: "row" }, d.smart_audio.map((t) => h("span", { class: "chip", text: detectLabel(t) })))) : null));
}

// Near-live view: a large snapshot refreshed about every 2 s while the window is open.
let liveTimer = null;
function closeLive() {
  clearTimeout(liveTimer);
  liveTimer = null;
  document.querySelector(".live-modal")?.remove();
  document.removeEventListener("keydown", liveKeys);
}
function liveKeys(e) { if (e.key === "Escape") closeLive(); }
function openLive(cam) {
  closeLive();
  const img = h("img", { class: "live-img", alt: `${cam.name} live view` });
  const status = h("span", { class: "tiny muted", text: "connecting…" });
  const modal = h("div", { class: "live-modal", role: "dialog", "aria-label": `${cam.name} live view`,
    onclick: (e) => { if (e.target === modal) closeLive(); } },
  h("div", { class: "live-box" },
    h("div", { class: "live-head" }, h("span", { class: "dot ok" }), h("b", { text: cam.name }), h("span", { class: "chip", text: "≈ live · every 2 s" }),
      h("span", { class: "grow" }), status,
      h("button", { class: "icon-btn", type: "button", title: "Close (Esc)", onclick: closeLive }, icon("x"))),
    img));
  document.body.append(modal);
  document.addEventListener("keydown", liveKeys);
  const tick = () => {
    const next = new Image();
    const started = Date.now();
    next.onload = () => {
      img.src = next.src;
      status.textContent = `updated ${new Date().toLocaleTimeString()}`;
      liveTimer = setTimeout(tick, Math.max(0, 2000 - (Date.now() - started)));
    };
    next.onerror = () => { status.textContent = "no picture, retrying…"; liveTimer = setTimeout(tick, 4000); };
    next.src = `/api/protect/snapshot/${encodeURIComponent(cam.id)}?live=true&t=${Date.now()}`;
  };
  tick();
}

function protectCard(d) {
  const rows = [];
  if (d.kind === "Sensor") {
    if (d.open !== null && d.open !== undefined) rows.push(h("div", { class: "kv" }, h("span", { text: "Contact" }), pill(d.open ? "open" : "closed", d.open ? "warn" : "ok")));
    if (d.motion) rows.push(h("div", { class: "kv" }, h("span", { text: "Motion" }), pill("detected", "warn")));
    if (d.leak) rows.push(h("div", { class: "kv" }, h("span", { text: "Leak" }), pill("detected", "crit")));
    if (d.tamper) rows.push(h("div", { class: "kv" }, h("span", { text: "Tamper" }), pill("detected", "warn")));
    if (d.env) {
      rows.push(h("div", { class: "env" },
        h("div", {}, h("b", { text: typeof d.temperature === "number" ? `${d.temperature.toFixed(1)}°` : "–" }), h("span", { text: "Temp" })),
        h("div", {}, h("b", { text: typeof d.humidity === "number" ? `${Math.round(d.humidity)}%` : "–" }), h("span", { text: "Humidity" })),
        h("div", {}, h("b", { text: typeof d.light === "number" ? `${Math.round(d.light)}` : "–" }), h("span", { text: "Light (lx)" }))));
    }
  } else if (d.kind === "Light") {
    rows.push(h("div", { class: "kv" }, h("span", { text: "Light" }), pill(d.on ? "on" : "off", d.on ? "warn" : "off")));
    rows.push(h("div", { class: "kv" }, h("span", { text: "Mode" }), h("b", { text: [d.mode, d.when].filter(Boolean).join(" · ") || "–" })));
    if (typeof d.pir === "number") rows.push(h("div", { class: "kv" }, h("span", { text: "Motion sensitivity" }), h("b", { text: `${d.pir}%` })));
    rows.push(h("div", { class: "kv" }, h("span", { text: "Last motion" }), h("b", { text: d.last_motion ? ago(d.last_motion) : "–" })));
  } else if (d.kind === "Chime") {
    rows.push(h("div", { class: "kv" }, h("span", { text: "Volume" }), h("b", { text: d.volume ?? "–" })));
    rows.push(h("div", { class: "kv" }, h("span", { text: "Linked doorbells" }), h("b", { text: d.cameras ?? "–" })));
  } else if (d.kind === "Siren") {
    rows.push(h("div", { class: "kv" }, h("span", { text: "Status" }), pill(d.active ? "sounding" : "quiet", d.active ? "crit" : "ok")));
    rows.push(h("div", { class: "kv" }, h("span", { text: "Volume" }), h("b", { text: d.volume ?? "–" })));
    if (d.connection && !/^[a-z]+\d+$/i.test(d.connection)) rows.push(h("div", { class: "kv" }, h("span", { text: "Connection" }), h("b", { text: d.connection })));
  }
  return h("div", { class: `card ${d.leak || d.active ? "alarmed" : ""}` },
    h("div", { class: "dev" }, h("div", { class: "dev-ico" }, icon(protectIcon(d.kind, d))),
      h("div", {}, h("div", { class: "dev-name", text: d.name }),
        d.model && d.model.toLowerCase() !== d.kind.toLowerCase() ? h("div", { class: "dev-meta", text: d.model }) : null),
      h("span", { class: "grow" }), pill(d.state)),
    h("div", { class: "stack mt" }, rows,
      typeof d.battery === "number" ? h("div", { class: "batt" }, icon("battery"), batteryBar(d.battery)) : null,
      signalBar(d.signal)));
}

VIEW_FN.protect = () => {
  const pr = src("protect");
  const b = banner("protect", "UniFi Protect");
  if (!pr) return [b];
  const cams = pr.devices.filter((d) => d.kind === "Camera");
  const sensors = pr.devices.filter((d) => d.kind === "Sensor");
  const env = sensors.filter((d) => d.env && typeof d.temperature === "number");
  const lowBatt = pr.devices.filter((d) => d.battery_low || (typeof d.battery === "number" && d.battery < 20));
  const open = sensors.filter((d) => d.open === true);
  const sensorsList = pr.devices.filter((d) => d.kind === "Sensor");
  const extras = pr.devices.filter((d) => ["Light", "Siren", "Chime", "Viewer"].includes(d.kind));
  const nvr = pr.nvr || {};
  const alarmText = nvr.breach ? "Breach!" : nvr.external_alarm ? "Alarm Manager" : (nvr.arm_status || "–");
  return [
    b,
    pr.errors?.length ? h("div", { class: "banner info" }, icon("alert"), `Some device types could not be read: ${pr.errors.join("; ")}`) : null,
    kpiRow(
      kpi({ ico: "camera", tone: cams.every((c) => c.state === "online") ? "ok" : "crit", label: "Cameras online", value: `${cams.filter((c) => c.state === "online").length}`, unit: `/ ${cams.length}`, foot: `Protect ${pr.version || ""}` }),
      kpi({ ico: "sensor", tone: open.length ? "warn" : "ok", label: "Doors & windows", value: open.length ? `${open.length}` : "Closed", unit: open.length ? "open" : "", foot: `${plural(sensors.filter((d) => d.open !== null && d.open !== undefined).length, "contact sensor", "contact sensors")}` }),
      env.length ? kpi({ ico: "activity", tone: "teal", label: env.length === 1 ? env[0].name : "Climate", value: `${env[0].temperature.toFixed(1)}°`, foot: `${Math.round(env[0].humidity)}% humidity` }) : null,
      kpi({ ico: "battery", tone: lowBatt.length ? "warn" : "ok", label: "Low batteries", value: `${lowBatt.length}`, foot: "below 20%" }),
      kpi({ ico: "shield", tone: nvr.breach ? "crit" : "teal", label: "Alarm", value: alarmText, foot: nvr.external_alarm ? "managed by Alarm Manager" : "Protect arm mode" })),
    cams.length ? section("Cameras", "snapshots refresh every 30 s · click a picture for the live view",
      sortGrid("protect:cameras", h("div", { class: "grid g-cams" }, cams.map((d) => keyed(cameraCard(d), d.id))))) : null,
    sensorsList.length ? section("Sensors", `${sensorsList.filter((d) => d.state === "online").length}/${sensorsList.length} online`,
      sortGrid("protect:sensors", h("div", { class: "grid g-cards" }, sensorsList.map((d) => keyed(protectCard(d), d.id))))) : null,
    extras.length ? section("Lights, sirens & chimes", `${extras.filter((d) => d.state === "online").length}/${extras.length} online`,
      sortGrid("protect:extras", h("div", { class: "grid g-cards" }, extras.map((d) => keyed(protectCard(d), d.id))))) : null,
  ];
};

VIEW_FN.drive = () => {
  const uf = src("unifi"), px = src("proxmox"), pb = src("pbs");
  const nas = (uf?.devices || []).filter((d) => /UNAS|UNVR|NAS|DRIVE/i.test(`${d.model} ${d.name}`));
  // UNAS units are managed by the Drive app, not Network, so fall back to the service checks.
  const nasChecks = (src("services")?.services || []).filter((s) => s.icon === "hdd" || /UNAS|NAS|Drive/i.test(s.name));
  const shares = (px?.storage || []).filter((s) => ["nfs", "cifs"].includes(s.plugin));
  const uniqueShares = Object.values(Object.fromEntries(shares.map((s) => [s.storage, s])));
  return [
    h("div", { class: "banner info" }, icon("hdd"),
      "UniFi Drive has no public API yet, so this page combines the NAS status from UniFi Network with the share usage that Proxmox and PBS report."),
    !uf ? banner("unifi", "UniFi") : null,
    nas.length ? section("NAS", null, h("div", { class: "grid g-cards" }, nas.map((d) => h("div", { class: "card" },
      h("div", { class: "dev" }, h("div", { class: "dev-ico" }, icon("hdd")),
        h("div", {}, h("div", { class: "dev-name", text: d.name }), h("div", { class: "dev-meta", text: d.model })),
        h("span", { class: "grow" }), pill(d.state === "ONLINE" ? "online" : (d.state || "unknown").toLowerCase())),
      h("div", { class: "kv mt" }, h("span", { text: "IP" }), ipText(d.ip)))))) : null,
    !nas.length && nasChecks.length ? section("NAS", "from service checks", h("div", { class: "grid g-cards" }, nasChecks.map((s) =>
      h("a", { class: "card link", href: s.url, target: "_blank", rel: "noopener noreferrer" },
        h("div", { class: "dev" }, h("div", { class: "dev-ico" }, icon("hdd")),
          h("div", {}, h("div", { class: "dev-name", text: s.name }), h("div", { class: "dev-meta", text: (s.url || "").replace(/^https?:\/\//, "") })),
          h("span", { class: "grow" }), pill(s.state === "up" ? "online" : s.state)),
        h("div", { class: "kv mt" }, h("span", { text: "Response" }), h("b", { text: s.ms !== null && s.ms !== undefined ? `${s.ms} ms` : "–" })))))) : null,
    !nas.length && !nasChecks.length ? h("div", { class: "banner info" }, icon("link"),
      "Add your NAS to services: in config.yaml (icon: hdd) to see its status here.") : null,
    section("Shares used by Proxmox", uniqueShares.length ? `${uniqueShares.length}` : "none",
      uniqueShares.length ? h("div", { class: "grid g-3" }, uniqueShares.map((s) => h("div", { class: "card" },
        h("div", { class: "card-title" }, icon("disk"), s.storage, h("span", { class: "sub", text: s.plugin.toUpperCase() })),
        h("div", { class: "meter-label" }, h("span", { text: "used" }), h("b", { text: `${bytes(s.disk)} / ${bytes(s.maxdisk)}` })),
        meter(frac(s.disk, s.maxdisk), undefined, 0.75, 0.85))))
        : h("div", { class: "card" }, h("div", { class: "empty" }, h("span", { text: px ? "No NFS/SMB storage in Proxmox." : "Connect Proxmox to see share usage." })))),
    pb ? section("Backup datastores (PBS)", null, h("div", { class: "grid g-3" }, pb.datastores.map((d) => h("div", { class: "card" },
      h("div", { class: "card-title" }, icon("archive"), d.store, h("span", { class: "sub", text: "datastore" })),
      h("div", { class: "meter-label" }, h("span", { text: "used" }), h("b", { text: `${bytes(d.used)} / ${bytes(d.total)}` })),
      meter(frac(d.used, d.total), undefined, 0.75, 0.85))))) : null,
  ];
};

function ciPill(ci) {
  if (!ci) return pill("no runs", "off");
  if (ci.status !== "completed") return pill("running", "warn");
  return ci.conclusion === "success" ? pill("passing", "ok") : pill(ci.conclusion || "unknown", "crit");
}

VIEW_FN.github = () => {
  const gh = src("github");
  const b = banner("github", "GitHub");
  if (!gh) return [b];
  const repos = gh.repos;
  const passing = repos.filter((r) => r.ci?.conclusion === "success").length;
  const alerts = repos.reduce((s, r) => s + (r.dependabot_alerts || 0), 0);
  const prs = repos.reduce((s, r) => s + (r.open_prs || 0), 0);
  const ext = (href, ...kids) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, ...kids);
  return [
    b,
    kpiRow(
      kpi({ ico: "branch", label: "Repositories", value: `${repos.length}`, foot: `${repos.filter((r) => r.private).length} private` }),
      kpi({ ico: "shieldcheck", tone: passing === repos.filter((r) => r.ci).length ? "ok" : "warn", label: "CI passing", value: `${passing}`, unit: `/ ${repos.filter((r) => r.ci).length}`, foot: "default branch" }),
      kpi({ ico: "pr", tone: "teal", label: "Open pull requests", value: `${prs}`, foot: "across all repos" }),
      kpi({ ico: "alert", tone: alerts ? "warn" : "ok", label: "Dependabot alerts", value: `${alerts}`, foot: "open vulnerabilities" })),
    section("Repositories", null, sortGrid("github:repos", h("div", { class: "grid g-3" }, repos.map((r) => keyed(h("div", { class: "card" },
      h("div", { class: "repo-head" }, icon("branch"), ext(r.url, h("span", { class: "repo-name", text: r.name })),
        h("span", { class: "grow" }), r.error ? pill("error", "crit") : pill(r.private ? "private" : "public", r.private ? "off" : "ok")),
      h("div", { class: "repo-desc", text: r.error || r.description || "" }),
      r.error ? null : h("div", { class: "repo-stats" },
        h("div", { class: "repo-stat" }, h("div", { class: "l", text: "CI" }), h("div", { class: "v" }, r.ci?.url ? ext(r.ci.url, ciPill(r.ci)) : ciPill(r.ci))),
        h("div", { class: "repo-stat" }, h("div", { class: "l", text: "Latest release" }), h("div", { class: "v" },
          r.release ? ext(r.release.url, icon("tag"), r.release.tag) : h("span", { class: "muted", text: "none" }))),
        h("div", { class: "repo-stat" }, h("div", { class: "l", text: "Open PRs" }), h("div", { class: "v", text: r.open_prs ?? "–" })),
        h("div", { class: "repo-stat" }, h("div", { class: "l", text: "Dependabot alerts" }), h("div", { class: "v" },
          r.dependabot_alerts === null || r.dependabot_alerts === undefined ? h("span", { class: "muted", text: "no access" })
            : r.dependabot_alerts ? pill(`${r.dependabot_alerts} open`, "warn") : pill("none", "ok")))),
      r.error ? null : h("div", { class: "kv mt" }, h("span", { text: [r.language, r.stars ? `★ ${r.stars}` : null].filter(Boolean).join(" · ") || " " }),
        h("b", { text: r.pushed_at ? `pushed ${ago(Date.parse(r.pushed_at) / 1000)}` : "" }))), r.full_name))))),
  ];
};

// Public (internet) IPs are hidden until clicked, so screenshots don't leak them.
function isPrivateIp(ip) {
  if (!ip) return true;
  const m = /^(\d+)\.(\d+)\./.exec(ip);
  if (!m) return /^(fe80|fc|fd|::1)/i.test(ip);
  const a = +m[1], b = +m[2];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}
function ipText(ip) {
  if (!ip) return h("b", { class: "mono", text: "–" });
  if (isPrivateIp(ip)) return h("b", { class: "mono", text: ip });
  const el = h("button", { class: "mono reveal", type: "button", title: "Public IP: click to show", text: "••• public" });
  el.addEventListener("click", () => {
    const shown = el.dataset.shown === "1";
    el.dataset.shown = shown ? "0" : "1";
    el.textContent = shown ? "••• public" : ip;
  });
  return el;
}

function devIcon(d) {
  const m = `${d.model || ""}`.toUpperCase();
  if ((d.features || []).includes("accessPoint") || /^U[67]|AP|NANOHD|LITE/.test(m)) return "wifi";
  if (/UDM|UCG|UXG|UDR|GATEWAY|CLOUD/.test(m)) return "router";
  if (/NAS|UNAS/.test(m)) return "disk";
  if ((d.features || []).includes("switching") || /USW|SWITCH/.test(m)) return "switch";
  return "network";
}

function rate(bps) {
  if (bps === null || bps === undefined) return "–";
  const u = ["bps", "Kbps", "Mbps", "Gbps"];
  let i = 0, n = bps;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}
const pctMeter = (v) => (typeof v === "number" ? meter(v / 100) : h("span", { class: "muted", text: "–" }));

const poeOn = (v) => v === true || ["UP", "ON", "ACTIVE", "POWERED"].includes(String(v || "").toUpperCase());

function portStrip(ports) {
  return h("div", { class: "ports" }, ports.map((p) => {
    const up = p.state === "UP";
    const fast = (p.speed || 0) >= 10000 ? "x10" : (p.speed || 0) >= 2500 ? "x25" : "";
    return h("span", { class: `port ${up ? "up" : "down"} ${fast} ${p.connector === "SFPPLUS" ? "sfp" : ""}`,
      title: `Port ${p.idx}: ${up ? `${p.speed >= 1000 ? `${p.speed / 1000} G` : `${p.speed} M`}` : "down"}${p.connector ? ` · ${p.connector}` : ""}${poeOn(p.poe) ? " · PoE on" : ""}` },
    h("i", { text: p.idx }), poeOn(p.poe) ? h("b", { class: "poe" }) : null);
  }));
}

function netDeviceCard(d) {
  const ap = (d.features || []).includes("accessPoint");
  const ports = d.ports || [];
  const upPorts = ports.filter((p) => p.state === "UP").length;
  return h("div", { class: "card" },
    h("div", { class: "dev" }, h("div", { class: "dev-ico" }, icon(devIcon(d))),
      h("div", {}, h("div", { class: "dev-name", text: d.name || d.mac }), h("div", { class: "dev-meta", text: d.model || "" })),
      h("span", { class: "grow" }), pill(d.state === "ONLINE" ? "online" : (d.state || "unknown").toLowerCase())),
    h("div", { class: "stack mt" },
      h("div", { class: "kv" }, h("span", { text: isPrivateIp(d.ip) ? "IP" : "WAN IP" }), ipText(d.ip)),
      h("div", { class: "kv" }, h("span", { text: "Firmware" }), h("b", {}, d.firmware || "–", d.update ? h("span", { class: "pill warn plain mini", text: "update" }) : null)),
      h("div", { class: "kv" }, h("span", { text: "Uptime" }), h("b", { text: dur(d.uptime) })),
      d.uplink_to ? h("div", { class: "kv" }, h("span", { text: "Uplink" }), h("b", { text: d.uplink_to })) : null,
      h("div", { class: "kv" }, h("span", { text: "Traffic" }), h("b", { class: "mono" }, `↓ ${rate(d.rx)}  ↑ ${rate(d.tx)}`)),
      h("div", { class: "kv-meter" }, h("span", { text: "CPU" }), pctMeter(d.cpu)),
      h("div", { class: "kv-meter" }, h("span", { text: "RAM" }), pctMeter(d.mem)),
      ap ? h("div", { class: "kv" }, h("span", { text: "Clients" }), h("b", { text: d.clients })) : null,
      ap && d.radios?.length ? h("div", { class: "row" }, d.radios.map((r) => h("span", { class: "chip", title: r.standard || "",
        text: `${r.ghz} GHz · ch ${r.channel ?? "?"} · ${r.width ?? "?"} MHz${typeof r.retries === "number" ? ` · ${r.retries}% retry` : ""}` }))) : null,
      ports.length ? h("div", {}, h("div", { class: "meter-label" }, h("span", { text: "Ports" }), h("b", { text: `${upPorts} / ${ports.length} up` })), portStrip(ports)) : null));
}

VIEW_FN.network = () => {
  const uf = src("unifi");
  const b = banner("unifi", "UniFi");
  if (!uf) return [b];
  const colors = ["var(--accent)", "var(--accent-2)", "var(--warn)", "var(--crit)", "var(--off)"];
  const types = Object.entries(uf.clients_by_type || {});
  const total = types.reduce((s, [, n]) => s + n, 0) || 1;
  const on = uf.devices.filter((x) => x.state === "ONLINE").length;
  const updates = uf.devices.filter((x) => x.update).length;
  const q = (state.q.clients || "").toLowerCase();
  const kind = state.clientType || "all";
  const clients = (uf.client_list || []).filter((c) => (kind === "all" || c.type === kind)
    && (!q || `${c.name} ${c.ip} ${c.via}`.toLowerCase().includes(q)));
  const seg = h("div", { class: "seg" }, [["all", "All"], ["Wireless", "Wi-Fi"], ["Wired", "Wired"]].map(([k, label]) =>
    h("button", { class: kind === k ? "on" : "", type: "button", onclick: () => { state.clientType = k; render(); } }, label)));
  return [
    b,
    kpiRow(
      kpi({ ico: "network", tone: on === uf.devices.length ? "ok" : "warn", label: "Devices online", value: `${on}`, unit: `/ ${uf.devices.length}`, foot: `UniFi Network ${uf.version || ""}` }),
      kpi({ ico: "users", tone: "teal", label: "Clients", value: `${uf.clients}`, foot: types.map(([t, n]) => `${n} ${t.toLowerCase()}`).join(" · ") }),
      kpi({ ico: "wifi", label: "Wi-Fi networks", value: `${(uf.wifi || []).filter((w) => w.enabled).length}`, foot: "broadcasting" }),
      kpi({ ico: "layers", tone: "teal", label: "Networks", value: `${(uf.networks || []).length}`, foot: "VLANs" }),
      kpi({ ico: "refresh", tone: updates ? "warn" : "ok", label: "Firmware", value: updates ? `${updates}` : "Current", unit: updates ? "updates" : "", foot: updates ? "available" : "all devices" })),
    section("Devices", null, sortGrid("network:devices", h("div", { class: "grid g-3" }, uf.devices.map((d) => keyed(netDeviceCard(d), d.id || d.name))))),
    h("div", { class: "grid g-2 section" },
      h("div", {}, h("div", { class: "section-head" }, h("h2", { text: "Networks" })),
        h("div", { class: "card flush" }, table(["Name", "VLAN", "Status"], (uf.networks || []).map((n) => [
          h("div", { class: "cell-name" }, n.name, n.default ? h("span", { class: "chip", text: "default" }) : null),
          h("td", { class: "num mono", text: n.vlan ?? "–" }), pill(n.enabled ? "enabled" : "disabled", n.enabled ? "ok" : "off")]), "No networks"))),
      h("div", {}, h("div", { class: "section-head" }, h("h2", { text: "Wi-Fi" })),
        h("div", { class: "card flush" }, table(["SSID", "Security", "Bands", "Network"], (uf.wifi || []).map((w) => [
          h("div", { class: "cell-name" }, h("span", { class: `dot ${w.enabled ? "ok" : ""}` }), w.name),
          h("span", { class: "tiny", text: w.security }), h("div", { class: "row" }, w.bands.map((g) => h("span", { class: "chip", text: `${g}` }))), w.network]), "No Wi-Fi")))),
    types.length ? section("Clients by connection", null, h("div", { class: "card" },
      h("div", { class: "stackbar" }, types.map(([, n], i) => h("span", { style: { width: pct(n / total), background: colors[i % colors.length] } }))),
      h("div", { class: "legend" }, types.map(([t, n], i) => h("span", {}, h("i", { style: { background: colors[i % colors.length] } }), `${t} ${n}`))))) : null,
    uf.client_list ? section("Clients", `${clients.length} shown`,
      h("div", { class: "toolbar" }, searchBox("clients", "Filter by name, IP or device…"), seg),
      h("div", { class: "card flush mt" }, table(["Name", "Type", "IP", "Connected to", "Since"], clients.map((c) => [
        h("div", { class: "cell-name" }, icon(c.type === "Wired" ? "switch" : "wifi"), c.name || "–"),
        c.type, ipText(c.ip), c.via || "–", h("span", { class: "muted", text: c.since ? ago(Date.parse(c.since) / 1000) : "–" })]), "No clients match"))) : null,
  ];
};

function sensorIcon(e) {
  const dc = e.device_class;
  if (dc === "window") return "window";
  if (dc === "motion") return "motion";
  return "door";
}

VIEW_FN.home = () => {
  const ha = src("homeassistant");
  const b = banner("homeassistant", "Home Assistant");
  if (!ha) return [b];
  const alarm = ha.entities.find((e) => e.entity_id.startsWith("alarm_control_panel."));
  const people = ha.entities.filter((e) => e.entity_id.startsWith("person."));
  const sensors = ha.entities.filter((e) => e.entity_id.startsWith("binary_sensor."));
  const others = ha.entities.filter((e) => !/^(alarm_control_panel|person|binary_sensor)\./.test(e.entity_id));
  const open = sensors.filter((s) => s.state === "on").length;
  const alarmCls = !alarm ? "" : alarm.state.startsWith("armed") || alarm.state === "triggered" ? "armed" : alarm.state === "disarmed" ? "disarmed" : "pending";
  return [
    b,
    h("div", { class: "grid g-3" },
      alarm ? h("div", { class: "card" }, h("div", { class: `alarm ${alarmCls}` },
        h("div", { class: "alarm-ico" }, icon(alarmCls === "disarmed" ? "unlock" : "lock")),
        h("div", {}, h("div", { class: "muted tiny", text: alarm.name }), h("div", { class: "alarm-state", text: alarm.state.replace(/_/g, " ") })))) : null,
      people.length ? h("div", { class: "card" }, h("div", { class: "card-title" }, icon("users"), "People"),
        h("div", { class: "people" }, people.map((p) => h("div", { class: "person" },
          h("div", { class: `avatar ${p.state === "home" ? "" : "away"}`, text: (p.name || "?").slice(0, 1) }),
          h("div", {}, h("div", { text: p.name }), h("div", { class: "tiny muted", text: p.state === "home" ? "Home" : p.state === "not_home" ? "Away" : p.state })))))) : null,
      h("div", { class: "card" }, h("div", { class: "card-title" }, icon("home"), "Home Assistant", h("span", { class: "sub right", text: ha.version })),
        h("div", { class: "stack" },
          h("div", { class: "kv" }, h("span", { text: "Entities" }), h("b", { text: ha.entity_count })),
          h("div", { class: "kv" }, h("span", { text: "Lights on" }), h("b", { text: ha.lights_on })),
          h("div", { class: "kv" }, h("span", { text: "Unavailable" }), h("b", { text: ha.unavailable_count }))))),
    sensors.length ? section("Doors, windows & motion", open ? `${open} open / active` : "all closed",
      sortGrid("home:sensors", h("div", { class: "grid g-cards" }, sensors.map((s) => keyed(h("div", { class: `sensor ${s.state === "on" ? "open" : ""}` },
        h("div", { class: "s-ico" }, icon(sensorIcon(s))),
        h("div", {}, h("div", { text: s.name }), h("div", { class: "s-state", text: s.state === "on" ? (s.device_class === "motion" ? "Motion" : "Open") : s.state === "off" ? (s.device_class === "motion" ? "Clear" : "Closed") : s.state }))), s.entity_id))))) : null,
    others.length ? section("Other entities", null, h("div", { class: "card flush" }, table(["Entity", "State"], others.map((e) => [
      h("div", { class: "cell-name" }, e.name, h("span", { class: "sub mono", text: e.entity_id })), `${e.state}${e.unit ? ` ${e.unit}` : ""}`])))) : null,
    ha.unavailable_count ? section("Unavailable entities", `${ha.unavailable_count}`, h("div", { class: "card" },
      h("div", { class: "row" }, ha.unavailable.map((u) => h("span", { class: "chip mono", text: u }))))) : null,
  ];
};

function svcTile(s) {
  const ico = hasIcon(s.icon) ? s.icon : "globe";
  return h("a", { class: "card link svc", href: s.url, target: "_blank", rel: "noopener noreferrer" },
    h("div", { class: "svc-ico" }, icon(ico)),
    h("div", { style: { minWidth: "0" } }, h("div", { class: "svc-name", text: s.name }),
      h("div", { class: "svc-meta", text: s.description || (s.url || "").replace(/^https?:\/\//, "") })),
    h("div", { class: "svc-right" }, s.state === "unchecked" ? h("span", { class: "dot" }) : h("span", { class: `dot ${s.state === "up" ? "ok" : "crit"}` }),
      s.ms !== null && s.ms !== undefined ? h("span", { class: "svc-ms", text: `${s.ms} ms` }) : null));
}

VIEW_FN.services = () => {
  const sv = src("services");
  const b = banner("services", "Service checks");
  if (!sv) return [b];
  const groups = {};
  for (const s of sv.services) (groups[s.group] ||= []).push(s);
  return [b, Object.entries(groups).map(([g, list]) =>
    section(g, `${list.filter((x) => x.state === "up").length}/${list.length} up`,
      sortGrid(`services:${g}`, h("div", { class: "grid g-cards" }, list.map((s) => keyed(svcTile(s), s.name))))))];
};

VIEW_FN.alerts = () => {
  const d = state.data;
  const all = d.alerts;
  const crit = all.filter((a) => a.level === "critical"), warn = all.filter((a) => a.level !== "critical");
  const sources = Object.keys(d.sources);
  const failing = sources.filter((s) => !d.sources[s].ok);
  const counts = {};
  for (const a of all) counts[a.source] = (counts[a.source] || 0) + 1;
  const row = (a) => {
    const view = SOURCE_VIEW[a.source];
    return h("div", { class: `alert ${a.level}` },
      h("div", { class: "ico" }, icon(a.level === "critical" ? "octagon" : "alert")),
      h("div", { class: "grow" }, h("div", { class: "src", text: a.source }), h("div", { class: "txt", text: a.text })),
      view ? h("a", { class: "chip", href: `#${view}` }, "Open ", icon("chevron")) : null);
  };
  return [
    kpiRow(
      kpi({ ico: "octagon", tone: crit.length ? "crit" : "ok", label: "Critical", value: `${crit.length}`, foot: "need attention now" }),
      kpi({ ico: "alert", tone: warn.length ? "warn" : "ok", label: "Warnings", value: `${warn.length}`, foot: "worth a look" }),
      kpi({ ico: "activity", tone: failing.length ? "crit" : "ok", label: "Sources reachable", value: `${sources.length - failing.length}`, unit: `/ ${sources.length}`, foot: failing.length ? `failing: ${failing.join(", ")}` : "all connected" }),
      kpi({ ico: "clock", tone: "teal", label: "Last check", value: ago(d.generated).replace(" ago", ""), unit: "ago", foot: `every ${d.refresh}s` })),
    !all.length ? h("div", { class: "card section" }, alertList([])) : null,
    crit.length ? section("Critical", `${crit.length}`, h("div", { class: "card" }, h("div", { class: "alerts" }, crit.map(row)))) : null,
    warn.length ? section("Warnings", `${warn.length}`, h("div", { class: "card" }, h("div", { class: "alerts" }, warn.map(row)))) : null,
    all.length ? section("By source", null, h("div", { class: "row" }, Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([s, n]) =>
      h("span", { class: "chip", text: `${s} · ${n}` })))) : null,
  ];
};

const UPDATE_LABEL = { proxmox: "Proxmox nodes", pbs: "Backup Server", unifi: "UniFi firmware", portainer: "Portainer",
  docker: "Container images", homeassistant: "Home Assistant", github: "GitHub (Dependabot)" };
const UPDATE_ICON = { proxmox: "server", pbs: "archive", unifi: "network", portainer: "box", docker: "layers",
  homeassistant: "home", github: "branch" };

VIEW_FN.updates = () => {
  const ups = state.data.updates || [];
  const groups = {};
  for (const u of ups) (groups[u.source] ||= []).push(u);
  const checked = ["pve_updates", "portainer_updates", "unifi", "homeassistant", "github", "pbs"].filter((s) => state.data.sources[s]);
  const row = (u) => {
    const versions = u.current || u.latest ? h("span", { class: "mono tiny" }, `${u.current || "?"}`, u.latest ? ` → ${u.latest}` : "") : null;
    const list = u.items?.length ? h("details", { class: "pkgs" }, h("summary", { text: `Show ${u.items.length} package${u.items.length === 1 ? "" : "s"}` }),
      table(["Package", "Installed", "New"], u.items.map((p) => [h("span", { class: "mono", text: p.name }),
        h("span", { class: "mono muted", text: p.current || "–" }), h("span", { class: "mono", text: p.latest || "–" })]))) : null;
    return h("div", { class: "update" },
      h("div", { class: "update-main" },
        h("div", {}, h("div", { class: "txt" }, h("b", { text: u.name }), versions ? " " : "", versions),
          u.detail ? h("div", { class: "tiny muted", text: u.detail }) : null),
        h("span", { class: "grow" }),
        u.url ? h("a", { class: "chip", href: u.url, target: "_blank", rel: "noopener noreferrer" }, "Open ", icon("external"))
          : u.view ? h("a", { class: "chip", href: `#${u.view}` }, "Open ", icon("chevron")) : null),
      list);
  };
  return [
    kpiRow(
      kpi({ ico: "download", tone: ups.length ? "teal" : "ok", label: "Updates available", value: `${ups.length}`, foot: ups.length ? "across your lab" : "everything is current" }),
      Object.keys(UPDATE_LABEL).filter((k) => groups[k]).map((k) =>
        kpi({ ico: UPDATE_ICON[k], tone: "teal", label: UPDATE_LABEL[k], value: `${groups[k].length}`, foot: k === "proxmox" ? "nodes with packages" : "waiting" }))),
    !ups.length ? h("div", { class: "card section" }, h("div", { class: "empty" }, h("div", { class: "big" }, icon("shieldcheck")),
      h("b", { text: "Everything is up to date" }), h("span", { class: "tiny", text: `Checked: ${checked.map((s) => s.replace("_updates", "")).join(", ") || "nothing connected yet"}` }))) : null,
    Object.keys(UPDATE_LABEL).filter((k) => groups[k]).map((k) => section(UPDATE_LABEL[k], `${groups[k].length}`,
      h("div", { class: "card" }, groups[k][0].help ? h("div", { class: "update-help" }, icon("book"), groups[k][0].help) : null,
        h("div", { class: "updates" }, groups[k].map(row))))),
    h("div", { class: "tiny muted section", text: "Proxmox packages are checked every 30 min, container images every hour, the rest every refresh. Nothing is installed from here." }),
  ];
};

/* ---------------------------------------------------------- notes */
async function loadNotes() {
  const r = await fetch(`/api/notes?q=${encodeURIComponent(state.q.notes)}`);
  if (r.status === 401) { location.replace(`/login?reason=${signOutReason()}`); return; }
  const data = await r.json();
  state.notes = data.notes;
  state.notesWritable = !!data.writable;
  state.noteFolders = data.folders || [];
  if (!state.note && state.notes.length) await openNote(state.notes[0].path, false);
  render();
}
async function openNote(path, rerender = true) {
  const r = await fetch(`/api/notes/${path.split("/").map(encodeURIComponent).join("/")}`);
  state.note = r.ok ? await r.json() : null;
  if (rerender) render();
}

const jsonHeaders = { "Content-Type": "application/json", "X-Requested-With": "homelab-dashboard" };

function startNote(mode) {
  state.noteEdit = mode === "new"
    ? { mode, title: "", folder: "", content: "", tab: "write", error: "" }
    : { mode, path: state.note.path, title: state.note.title, content: state.note.source || "", tab: "write", error: "" };
  render();
  setTimeout(() => $(mode === "new" ? "note-title" : "note-text")?.focus(), 0);
}

async function saveNote() {
  const ed = state.noteEdit;
  if (!ed || ed.saving) return;
  ed.saving = true; ed.error = "";
  try {
    const r = ed.mode === "new"
      ? await fetch("/api/notes", { method: "POST", headers: jsonHeaders, credentials: "same-origin",
        body: JSON.stringify({ title: ed.title, folder: ed.folder, content: ed.content }) })
      : await fetch(`/api/notes/${ed.path.split("/").map(encodeURIComponent).join("/")}`, { method: "PUT", headers: jsonHeaders,
        credentials: "same-origin", body: JSON.stringify({ content: ed.content }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { ed.error = body.detail || `Save failed (HTTP ${r.status})`; ed.saving = false; render(); return; }
    state.noteEdit = null;
    state.notes = null;
    await openNote(body.path, false);
    await loadNotes();
  } catch (e) {
    ed.error = "Cannot reach the server."; ed.saving = false; render();
  }
}

async function deleteNote() {
  const path = state.note?.path;
  if (!path) return;
  const r = await fetch(`/api/notes/${path.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE", headers: jsonHeaders, credentials: "same-origin" });
  if (!r.ok) { const b = await r.json().catch(() => ({})); state.noteError = b.detail || "Delete failed"; render(); return; }
  state.confirmDelete = false; state.note = null; state.notes = null;
  await loadNotes();
}

function noteEditor() {
  const ed = state.noteEdit;
  const text = h("textarea", { id: "note-text", class: "note-text", spellcheck: "true", placeholder: "Write in Markdown…  # Heading, **bold**, - list, | table |" });
  text.value = ed.content;
  text.addEventListener("input", () => { ed.content = text.value; });
  text.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveNote(); }
    if (e.key === "Tab") { e.preventDefault(); const s = text.selectionStart; text.setRangeText("  ", s, text.selectionEnd, "end"); ed.content = text.value; }
  });
  const preview = h("article", { class: "prose note-preview" });
  if (ed.tab === "preview") {
    fetch("/api/notes-preview", { method: "POST", headers: jsonHeaders, credentials: "same-origin", body: JSON.stringify({ content: ed.content }) })
      .then((r) => r.json()).then((b) => { preview.innerHTML = b.html || ""; });
  }
  const title = h("input", { id: "note-title", class: "note-input", placeholder: "Title, e.g. UPS install", maxlength: "70", value: ed.title });
  title.addEventListener("input", () => { ed.title = title.value; });
  const folder = h("select", { class: "note-input" }, h("option", { value: "", text: "Top level" }),
    (state.noteFolders || []).map((f) => h("option", { value: f, text: f })));
  folder.value = ed.folder || "";
  folder.addEventListener("change", () => { ed.folder = folder.value; });
  const tab = (k, label) => h("button", { type: "button", class: ed.tab === k ? "on" : "", onclick: () => { ed.tab = k; render(); } }, label);
  return h("div", { class: "card note-editor" },
    h("div", { class: "row" }, h("b", { text: ed.mode === "new" ? "New note" : `Editing ${ed.path}` }), h("span", { class: "grow" }),
      h("div", { class: "seg" }, tab("write", "Write"), tab("preview", "Preview"))),
    ed.mode === "new" ? h("div", { class: "note-fields" }, title, folder) : null,
    ed.tab === "write" ? text : preview,
    ed.error ? h("div", { class: "form-error", text: ed.error }) : null,
    h("div", { class: "row note-actions" },
      h("span", { class: "tiny muted", text: "Markdown · Ctrl+S to save" }), h("span", { class: "grow" }),
      h("button", { type: "button", class: "btn ghost", onclick: () => { state.noteEdit = null; render(); } }, "Cancel"),
      h("button", { type: "button", class: "btn small", onclick: saveNote }, ed.saving ? "Saving…" : "Save")));
}

VIEW_FN.notes = () => {
  if (!state.notes) { loadNotes(); return [h("div", { class: "skel", style: { height: "300px" } })]; }
  const newBtn = h("button", { type: "button", class: "btn small", disabled: !state.notesWritable,
    title: state.notesWritable ? "Create a note" : "The notes folder is read-only (see README → Notes)",
    onclick: () => startNote("new") }, "+ New note");
  const list = h("div", { class: "card note-list" },
    h("div", { class: "row" }, searchBox("notes", "Search…"), newBtn),
    state.notesWritable ? null : h("div", { class: "tiny muted", text: "Read-only: the dashboard can't write to the notes folder (see README → Notes)." }),
    state.notes.length ? state.notes.map((n) => h("button", { class: `note-item ${state.note?.path === n.path ? "active" : ""}`,
      onclick: () => { state.noteEdit = null; state.confirmDelete = false; openNote(n.path); } },
      h("div", { class: "t", text: n.title }), h("div", { class: "m", text: `${n.folder ? `${n.folder} · ` : ""}${ago(n.modified)}` }),
      (n.hits || []).map((x) => h("div", { class: "hit", text: x }))))
      : h("div", { class: "empty" }, h("span", { text: "No notes yet. Click “New note” to write the first one." })));
  if (state.noteEdit) return [h("div", { class: "notes" }, list, noteEditor())];
  const body = h("div", { class: "card" });
  if (state.note) {
    const prose = h("article", { class: "prose" });
    prose.innerHTML = state.note.html; // rendered server-side by markdown-it with raw HTML disabled
    for (const a of prose.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href");
      if (/^https?:/i.test(href)) { a.target = "_blank"; a.rel = "noopener noreferrer"; continue; }
      if (/\.md(#.*)?$/i.test(href)) {
        const base = state.note.path.split("/").slice(0, -1);
        for (const part of href.replace(/#.*$/, "").split("/")) { if (part === "..") base.pop(); else if (part && part !== ".") base.push(part); }
        const target = base.join("/");
        a.addEventListener("click", (ev) => { ev.preventDefault(); openNote(target); });
      }
    }
    const canEdit = state.notesWritable && state.note.writable;
    const actions = h("div", { class: "row note-head" },
      h("span", { class: "tiny muted", text: `${state.note.path} · updated ${ago(state.note.modified)}` }), h("span", { class: "grow" }),
      canEdit ? h("button", { type: "button", class: "btn ghost small", onclick: () => startNote("edit") }, "Edit") : null,
      canEdit && !state.confirmDelete ? h("button", { type: "button", class: "btn ghost small danger", onclick: () => { state.confirmDelete = true; render(); } }, "Delete") : null,
      state.confirmDelete ? h("span", { class: "confirm" }, "Delete this note for good?",
        h("button", { type: "button", class: "btn small danger-solid", onclick: deleteNote }, "Delete"),
        h("button", { type: "button", class: "btn ghost small", onclick: () => { state.confirmDelete = false; render(); } }, "Keep")) : null);
    body.append(...[actions, state.noteError ? h("div", { class: "form-error", text: state.noteError }) : null, prose].filter(Boolean));
    state.noteError = "";
  } else {
    body.append(h("div", { class: "empty" }, h("span", { text: "Pick a note on the left, or create a new one." })));
  }
  return [h("div", { class: "notes" }, list, body)];
};

/* ============================================================ render & routing */
function render() {
  if (drag) return;
  if (!state.data && state.view !== "notes") {
    $("content").replaceChildren(h("div", { class: "grid g-kpi" }, [1, 2, 3, 4, 5, 6].map(() => h("div", { class: "skel", style: { height: "118px" } }))));
    return;
  }
  const active = document.activeElement;
  const focusId = active && active.id ? active.id : null;
  const caret = focusId && active.selectionStart;
  const v = VIEWS.find((x) => x.id === state.view);
  $("title").textContent = v.label;
  const kids = [];
  if (state.data?.demo) kids.push(h("div", { class: "demo-banner" }, icon("alert"), "Demo mode: sample data, not your lab."));
  if (state.editing) {
    kids.push(h("div", { class: "edit-banner" }, icon("move"),
      h("span", { text: "Drag cards to reorder them within their section. Changes save automatically." }),
      h("span", { class: "grow" }),
      h("button", { type: "button", class: "chip", onclick: async () => {
        for (const id of Object.keys(state.layout).filter((k) => k.startsWith(`${state.view}:`))) await saveLayout(id, []);
        render();
      } }, "Reset this page"),
      h("button", { type: "button", class: "chip on", onclick: () => setEditing(false) }, "Done")));
  }
  const viewFn = Object.hasOwn(VIEW_FN, state.view) ? VIEW_FN[state.view] : VIEW_FN.overview; // only our own views
  kids.push(...[viewFn()].flat(Infinity));
  $("content").replaceChildren(...kids.filter(Boolean));
  if (focusId) {
    const el = $(focusId);
    if (el) { el.focus(); if (caret !== null && el.setSelectionRange) el.setSelectionRange(caret, caret); }
  }
}

function route() {
  const id = (location.hash || "#overview").slice(1);
  state.view = VIEWS.some((v) => v.id === id) ? id : "overview";
  if (state.view === "notes") state.notes = null;
  renderNav();
  render();
  window.scrollTo({ top: 0 });
}

buildChrome();
route();
fetch("/api/layout", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : {})).then((l) => {
  state.layout = l.layout || {};
  render();
}).catch(() => {});
load();
(function poll() {
  setTimeout(async () => { if (!document.hidden) await load(); poll(); }, 1000 * (state.data?.refresh || 30));
})();
setInterval(tickUpdated, 1000);
startIdleWatch();
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
