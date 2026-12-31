// ==UserScript==
// @name         IG DM Wake-Up
// @namespace    ig-dm-wake-up
// @version      1.0.0
// @description  Silently catches up Instagram Web DMs when you come back to a backgrounded tab or browser. Falls back to a page reload only if that fails.
// @author       Nikour9
// @license      MIT
// @homepageURL  https://github.com/Nikour9/ig-dm-wake-up
// @supportURL   https://github.com/Nikour9/ig-dm-wake-up/issues
// @updateURL    https://raw.githubusercontent.com/Nikour9/ig-dm-wake-up/main/ig-dm-wake-up.user.js
// @downloadURL  https://raw.githubusercontent.com/Nikour9/ig-dm-wake-up/main/ig-dm-wake-up.user.js
// @match        https://www.instagram.com/*
// @run-at       document-start
// @inject-into  auto
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  /* ───────────── Settings (times in milliseconds) ───────────── */

  // Ignore absences shorter than this.
  const MIN_AWAY = 5_000;

  // How long the seamless refresh may take before the page is reloaded.
  const SEAMLESS_TIMEOUT = 10_000;

  // Never reconnect more often than this, however fast you switch apps.
  const RECONNECT_COOLDOWN = 20_000;

  // Never auto-reload more often than this.
  const RELOAD_COOLDOWN = 60_000;

  // When a seamless refresh isn't possible at all, reload only after an
  // absence at least this long.
  const RELOAD_MIN_AWAY = 30_000;

  // true = skip the seamless refresh and always do a full reload
  // (after RELOAD_MIN_AWAY, limited by RELOAD_COOLDOWN).
  const ALWAYS_RELOAD = false;

  /* ───────────── Internals: normally no need to touch ───────────── */

  const SETTLE = 400;             // ignore a tab that is only flicked past
  const NUDGE_AFTER = 3_000;      // when to prod Instagram if it hasn't reconnected
  const FRESH = 15_000;           // traffic this recent means the socket is alive
  const MAX_GAP = 90_000;         // a longer silence means the page was suspended
  const DM_SOCKET = /^wss:\/\/gateway\.instagram\.com\/ws\/lightspeed\b/;
  const DM_PATH = /^\/direct(\/|$)/;
  const RELOAD_KEY = 'ig-dm-wake-up:last-reload';

  let sock = null;                // Instagram's current DM socket (our record of it)
  let hiddenAt = document.hidden ? Date.now() : 0;
  let leftAt = 0;                 // start and end of the last absence that counted
  let returnedAt = 0;
  let longAway = false;
  let stale = false;              // DMs may be out of date and still need a refresh
  let lastReconnect = 0;
  let timer = 0;

  const onDirect = () => DM_PATH.test(location.pathname);
  let inDirect = onDirect();
  let dmsLoaded = inDirect;       // DMs were opened at some point in this page load

  const schedule = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
  const settled = () => { stale = longAway = false; clearTimeout(timer); };

  /* ───────────── Observing Instagram's own DM socket ───────────── */

  // Sync operation in a DM payload: 1 subscribed, 2 resnapshot, 3 delta,
  // 4 no-op, 5 failure, 0 unknown.
  function syncOperation(bytes) {
    try {
      const { payload } = JSON.parse(new TextDecoder().decode(bytes));
      const pb = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
      let i = 0;
      const varint = () => {
        let value = 0, scale = 1, b;
        do { b = pb[i++]; value += (b & 127) * scale; scale *= 128; } while (b & 128);
        return value;
      };
      while (i < pb.length) {
        const tag = varint();
        if ((tag & 7) !== 2) return 0;
        const length = varint();
        if (tag >> 3 === 2) return pb[i] >> 3;
        i += length;
      }
    } catch { /* unknown format */ }
    return 0;
  }

  // Does this message show that the server accepted the DM subscription?
  // It does so with a data frame, even when there is nothing new. Pings, acks
  // and stream handshakes don't count, nor does "I can't replay what you missed".
  function confirmsSync(data) {
    if (!(data instanceof ArrayBuffer)) return data instanceof Blob && data.size > 64;
    const b = new Uint8Array(data);
    let i = 0;
    while (i < b.length) {
      const type = b[i];
      if (type === 4 || type === 9 || type === 10) { i += 1; continue; }
      if (type === 14) { i += 3; continue; }
      const header = type === 3 ? 4 : 6;
      if (type !== 3 && type !== 12 && type !== 13 && type !== 15 && type !== 16 && type !== 17) return false;
      const end = i + header + (b[i + header - 3] | b[i + header - 2] << 8 | b[i + header - 1] << 16);
      if (type === 13 || type === 17) {
        const op = syncOperation(b.subarray(i + header + (type === 17 ? 3 : 2), end));
        if (op !== 2 && op !== 5) return true;
      }
      i = end;
    }
    return false;
  }

  function track(ws) {
    const rec = { ws, born: Date.now(), last: Date.now(), confirmed: false, suspended: false, retired: false };
    sock = rec;

    // These listeners are attached before Instagram's, so they run first and
    // can hide late events from a socket that has already been retired.
    const muted = (e) => {
      if (rec.retired && e.isTrusted) { e.stopImmediatePropagation(); return true; }
      return false;
    };
    ws.addEventListener('message', (e) => {
      if (muted(e)) return;
      const now = Date.now();
      // A frame after a long silence was probably queued while the page was
      // suspended, so it says nothing about the connection now.
      const awaySince = hiddenAt || (stale && leftAt);
      if (awaySince && now - Math.max(rec.last, awaySince) > MAX_GAP) rec.suspended = true;
      rec.last = now;
      if (!rec.confirmed && confirmsSync(e.data)) {
        rec.confirmed = true;
        if (rec === sock && !hiddenAt) settled();
      }
    });
    ws.addEventListener('close', muted);
    ws.addEventListener('error', muted);
  }

  if (!ALWAYS_RELOAD) {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args, newTarget) {
        const ws = Reflect.construct(target, args, newTarget);
        try { if (DM_SOCKET.test(ws.url)) track(ws); } catch { /* never break the site */ }
        return ws;
      },
    });
  }

  /* ───────────── Refreshing ───────────── */

  const isHealthy = () =>
    sock.ws.readyState === WebSocket.OPEN && sock.confirmed && !sock.suspended &&
    Date.now() - sock.last < FRESH;

  // Close the stale socket and report it to Instagram as a lost connection, the
  // same thing it sees when a phone changes networks. Instagram then reconnects
  // and asks for everything after the last message it has.
  function dropConnection(rec) {
    rec.retired = true;
    rec.ws.close();
    rec.ws.dispatchEvent(new CloseEvent('close', { code: 1006, wasClean: false }));
  }

  function reload() {
    if (document.hidden || !onDirect() || !navigator.onLine) return; // stays stale, retried later
    try {
      if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY)) < RELOAD_COOLDOWN) return;
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch { return; } // can't rate-limit without storage, so don't risk a loop
    location.reload();
  }

  function refresh() {
    if (!stale || document.hidden || !onDirect() || !navigator.onLine) return;

    if (!sock) { // hook unavailable, or Instagram changed its connection
      if (longAway) reload(); else settled();
      return;
    }
    if (isHealthy()) {
      // Traffic since you left proves the connection survived. Otherwise give it
      // a moment to show a sign of life before deciding.
      if (sock.last > leftAt) settled(); else schedule(refresh, sock.last + FRESH - Date.now());
      return;
    }

    if (sock.ws.readyState === WebSocket.OPEN && sock.born < returnedAt) {
      const wait = lastReconnect + RECONNECT_COOLDOWN - Date.now();
      if (wait > 0) { schedule(refresh, wait); return; }
      lastReconnect = Date.now();
      dropConnection(sock);
    }

    // Success is noticed in track(). Otherwise prod Instagram once, then reload.
    schedule(() => {
      if (sock.ws.readyState > WebSocket.OPEN) window.dispatchEvent(new Event('online'));
      schedule(reload, SEAMLESS_TIMEOUT - NUDGE_AFTER);
    }, NUDGE_AFTER);
  }

  /* ───────────── Triggers (events only, no polling) ───────────── */

  function onHide() {
    clearTimeout(timer);
    hiddenAt = hiddenAt || Date.now();
  }

  function onReturn() {
    if (!hiddenAt || document.hidden) return;
    const now = Date.now();
    const away = now - hiddenAt;
    hiddenAt = 0;
    if (away >= MIN_AWAY) {
      stale = true;
      leftAt = now - away;
      returnedAt = now;
      longAway = longAway || away >= RELOAD_MIN_AWAY;
    }
    if (stale) schedule(refresh, SETTLE);
  }

  document.addEventListener('visibilitychange', () => (document.hidden ? onHide() : onReturn()));
  document.addEventListener('freeze', () => { if (sock) sock.suspended = true; });
  window.addEventListener('pageshow', onReturn);

  // Connectivity came back while a refresh was still due.
  window.addEventListener('online', (e) => { if (e.isTrusted && stale) schedule(refresh, SETTLE); });

  // Returned on the feed or elsewhere, then opened DMs without a page load.
  const onNavigate = () => {
    const entered = onDirect() && !inDirect;
    inDirect = onDirect();
    if (!entered) return;
    if (!sock && !dmsLoaded) settled(); // first visit, so Instagram loads them fresh
    dmsLoaded = true;
    if (stale) schedule(refresh, SETTLE);
  };
  if (window.navigation) window.navigation.addEventListener('currententrychange', onNavigate);
  else window.addEventListener('popstate', onNavigate);
})();
