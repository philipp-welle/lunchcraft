/* Google Drive (Google Sheet + Apps Script) Sync Manager for Shared iPhones */

window.LunchCraftSync = (() => {
  const STATE_KEY = "lunchcraft_pwa_state_v1";
  const CFG_KEY = "lunchcraft_sync_cfg_v1";
  const POLL_MS = 15000;

  let config = loadConfig();
  let pushTimer = null;
  let pollTimer = null;
  let statusCallback = null;
  let remoteUpdateCallback = null;
  let lastStatus = { state: "local", text: "Local only" };
  let isSyncing = false;

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { scriptUrl: "", pin: "" };
  }

  function saveConfig(next) {
    config = {
      scriptUrl: String(next.scriptUrl || "").trim(),
      pin: String(next.pin || "").trim(),
    };
    localStorage.setItem(CFG_KEY, JSON.stringify(config));
    emitStatus(isConfigured() ? "idle" : "local", isConfigured() ? "Ready to sync" : "Local only");
    restartPolling();
  }

  function getConfig() {
    return { ...config };
  }

  function isConfigured() {
    return Boolean(config.scriptUrl && config.pin);
  }

  function checkInviteLink() {
    try {
      const params = new URLSearchParams(window.location.search);
      const syncParam = params.get("sync");
      if (syncParam && syncParam.startsWith("https://script.google.com/")) {
        const next = { scriptUrl: syncParam.trim(), pin: config.pin || "" };
        saveConfig(next);
        // Strip query param cleanly from address bar
        window.history.replaceState({}, document.title, window.location.pathname);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function buildShareLink() {
    if (!config.scriptUrl) return "";
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?sync=${encodeURIComponent(config.scriptUrl)}`;
  }

  function emitStatus(state, text) {
    lastStatus = { state, text };
    if (statusCallback) statusCallback(lastStatus);
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return null;
  }

  function saveLocalState(stateObj, markPending = false) {
    const copy = {
      ...stateObj,
      updated_at: stateObj.updated_at || Date.now(),
      _pendingPush: markPending ? true : Boolean(stateObj._pendingPush),
    };
    localStorage.setItem(STATE_KEY, JSON.stringify(copy));
    return copy;
  }

  async function pullRemote() {
    if (!isConfigured()) {
      emitStatus("local", "Local only");
      return { ok: false, reason: "not_configured" };
    }
    if (!navigator.onLine) {
      emitStatus("offline", "Offline (saved locally)");
      return { ok: false, reason: "offline" };
    }
    if (isSyncing) return { ok: false, reason: "busy" };

    isSyncing = true;
    emitStatus("syncing", "Syncing…");
    try {
      const sep = config.scriptUrl.includes("?") ? "&" : "?";
      const url = `${config.scriptUrl}${sep}pin=${encodeURIComponent(config.pin)}&t=${Date.now()}`;
      const res = await fetch(url, { method: "GET", cache: "no-store" });
      const data = await res.json();
      if (!data.ok) {
        emitStatus("error", data.error || "Sync failed");
        isSyncing = false;
        return { ok: false, error: data.error || "Sync failed" };
      }

      const local = loadLocalState();
      const remote = data.state;

      // If local has unpushed offline changes, push them up instead of clobbering
      if (local && local._pendingPush) {
        isSyncing = false;
        await pushRemote(local);
        return { ok: true, action: "pushed_pending" };
      }

      if (remote && (!local || (remote.updated_at || 0) > (local.updated_at || 0))) {
        const saved = saveLocalState({ ...remote, _pendingPush: false }, false);
        emitStatus("synced", "Synced with Drive");
        isSyncing = false;
        if (remoteUpdateCallback) remoteUpdateCallback(saved);
        return { ok: true, action: "pulled", state: saved };
      }

      // If remote is empty (brand-new Google Sheet!), seed it with our local state
      if (!remote && local) {
        isSyncing = false;
        await pushRemote(local);
        return { ok: true, action: "seeded_remote" };
      }

      emitStatus("synced", "Synced with Drive");
      isSyncing = false;
      return { ok: true, action: "up_to_date" };
    } catch (err) {
      emitStatus(navigator.onLine ? "error" : "offline", navigator.onLine ? "Sync error" : "Offline (saved locally)");
      isSyncing = false;
      return { ok: false, error: String(err.message || err) };
    }
  }

  async function pushRemote(stateObj, overview = null) {
    const stamped = {
      ...stateObj,
      updated_at: Date.now(),
      _pendingPush: true,
    };
    saveLocalState(stamped, true);

    if (!isConfigured()) {
      emitStatus("local", "Local only");
      return { ok: false, reason: "not_configured" };
    }
    if (!navigator.onLine) {
      emitStatus("offline", "Offline (will sync later)");
      return { ok: false, reason: "offline" };
    }

    isSyncing = true;
    emitStatus("syncing", "Saving to Drive…");
    try {
      const cleanState = { ...stamped };
      delete cleanState._pendingPush;

      // Use text/plain to avoid CORS preflight OPTIONS block on Google Apps Script + iOS Safari!
      const res = await fetch(config.scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          pin: config.pin,
          action: "save",
          state: cleanState,
          overview,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        emitStatus("error", data.error || "Save failed");
        isSyncing = false;
        return { ok: false, error: data.error };
      }
      saveLocalState({ ...cleanState, _pendingPush: false }, false);
      emitStatus("synced", "Synced with Drive");
      isSyncing = false;
      return { ok: true };
    } catch (err) {
      emitStatus(navigator.onLine ? "error" : "offline", navigator.onLine ? "Save failed (retrying)" : "Offline (will sync later)");
      isSyncing = false;
      return { ok: false, error: String(err.message || err) };
    }
  }

  function schedulePush(stateObj, overview = null) {
    const stamped = { ...stateObj, updated_at: Date.now(), _pendingPush: true };
    saveLocalState(stamped, true);
    if (!isConfigured()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushRemote(stamped, overview);
    }, 650);
  }

  function restartPolling() {
    clearInterval(pollTimer);
    if (!isConfigured()) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        pullRemote();
      }
    }, POLL_MS);
  }

  function start(onStatus, onRemoteUpdate) {
    statusCallback = onStatus;
    remoteUpdateCallback = onRemoteUpdate;
    const invited = checkInviteLink();

    window.addEventListener("online", () => {
      if (isConfigured()) pullRemote();
    });
    window.addEventListener("offline", () => {
      emitStatus("offline", "Offline (saved locally)");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && isConfigured()) {
        pullRemote();
      }
    });

    if (isConfigured()) {
      emitStatus("syncing", "Connecting…");
      restartPolling();
    } else {
      emitStatus("local", "Local only");
    }
    return { invited, configured: isConfigured() };
  }

  function compressImageFile(file, maxWidth = 640, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image file"));
        img.onload = () => {
          const scale = Math.min(1, maxWidth / img.width);
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  return {
    start,
    getConfig,
    saveConfig,
    isConfigured,
    buildShareLink,
    loadLocalState,
    saveLocalState,
    pullRemote,
    pushRemote,
    schedulePush,
    compressImageFile,
    getStatus: () => lastStatus,
  };
})();
