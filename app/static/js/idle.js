// Idle sign-out. The server ends a session after DASH_IDLE_MINUTES without user activity;
// this module tells the server when the user is active (throttled), warns a minute before
// sign-out and then signs out. Background polling never counts as activity.
const HEADERS = { "X-Requested-With": "homelab-dashboard" };
const WARN_SECONDS = 60;
const SEND_EVERY_MS = 60_000;
const CHECK_EVERY_MS = 10_000;
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"];

let idleSeconds = 0;
let lastLocal = Date.now();
let lastSent = 0;
let trailing = null;
let lastCheck = 0;
let checking = false;
let leaving = false;
let toast = null;

function signedOut(reason) {
  if (leaving) return;
  leaving = true;
  location.replace(`/login?reason=${reason}`);
}

/** Why a 401 happened: "idle" if we were at (or past) the idle limit, else "expired". */
export function signOutReason() {
  return idleSeconds && idleSeconds - (Date.now() - lastLocal) / 1000 < 10 ? "idle" : "expired";
}

async function api(path, method = "GET") {
  try {
    const r = await fetch(path, { method, credentials: "same-origin", headers: method === "GET" ? {} : HEADERS });
    if (r.status === 401) { signedOut(signOutReason()); return null; }
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null; // network blip: keep the local timer running, the server still enforces
  }
}

function syncFromServer(s) {
  // Only ever move forward: the server may not have heard about the latest input yet.
  if (s && typeof s.idle_remaining === "number") {
    lastLocal = Math.max(lastLocal, Date.now() - (idleSeconds - s.idle_remaining) * 1000);
  }
}

function send() {
  trailing = null;
  lastSent = Date.now();
  api("/api/activity", "POST");
}

function activity() {
  if (leaving) return;
  lastLocal = Date.now();
  hideToast();
  const wait = lastSent + SEND_EVERY_MS - Date.now();
  if (wait <= 0) send();
  else if (!trailing) trailing = setTimeout(send, wait); // make sure the last bit of activity reaches the server
}

function showToast(seconds) {
  if (!toast) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn small";
    btn.textContent = "Stay signed in";
    btn.addEventListener("click", () => { lastSent = 0; activity(); });
    toast = document.createElement("div");
    toast.className = "idle-toast";
    toast.setAttribute("role", "alertdialog");
    toast.setAttribute("aria-live", "assertive");
    toast.append(document.createElement("span"), btn);
    document.body.append(toast);
  }
  toast.firstChild.textContent = `No activity. Signing you out in ${seconds} s.`;
}

function hideToast() {
  if (toast) { toast.remove(); toast = null; }
}

async function tick() {
  if (leaving || checking) return;
  let remaining = idleSeconds - (Date.now() - lastLocal) / 1000;
  if (remaining > WARN_SECONDS) { hideToast(); return; }
  // Close to the limit: ask the server, which also knows about activity in other tabs.
  if (Date.now() - lastCheck > CHECK_EVERY_MS || remaining <= 0) {
    checking = true;
    lastCheck = Date.now();
    const s = await api("/api/session");
    checking = false;
    if (leaving) return;
    syncFromServer(s);
    remaining = idleSeconds - (Date.now() - lastLocal) / 1000;
    if (remaining > WARN_SECONDS) { hideToast(); return; }
  }
  if (remaining <= 1) {
    await fetch("/api/logout", { method: "POST", headers: HEADERS, credentials: "same-origin" }).catch(() => {});
    signedOut("idle");
    return;
  }
  showToast(Math.ceil(remaining));
}

export async function startIdleWatch() {
  const s = await api("/api/session");
  if (!s || !s.idle_seconds) return; // idle sign-out turned off
  idleSeconds = s.idle_seconds;
  syncFromServer(s);
  lastSent = 0; // the first input after load is sent straight away
  for (const ev of EVENTS) window.addEventListener(ev, activity, { passive: true, capture: true });
  setInterval(tick, 1000);
}
