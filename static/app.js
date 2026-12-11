/*
 * Keyboard-only kiosk frontend. One page, two screens (config / display)
 * toggled purely in JS - never a full page navigation after the first
 * load, so timers (inactivity countdown, iframe refresh, mode poll) just
 * keep running underneath whichever screen is visible.
 */
(() => {
  const configScreen = document.getElementById("config-screen");
  const displayScreen = document.getElementById("display-screen");
  const configForm = document.getElementById("config-form");
  const urlInput = document.getElementById("url-input");
  const refreshSelect = document.getElementById("refresh-select");
  const historyList = document.getElementById("history-list");
  const countdownEl = document.getElementById("countdown");
  const errorMsg = document.getElementById("error-msg");
  const displayFrame = document.getElementById("display-frame");

  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.hidden = false;
  }

  function clearError() {
    errorMsg.hidden = true;
    errorMsg.textContent = "";
  }

  // Safety net: on an unattended kiosk, a silently-swallowed JS error is
  // the worst possible failure mode (screen just looks "stuck" with no
  // clue why). Surface anything uncaught directly on screen instead.
  window.addEventListener("error", (e) => {
    showError(`JS-feil: ${e.message} (${e.filename}:${e.lineno})`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    showError(`Ubehandlet feil: ${e.reason}`);
  });

  let state = null;          // last known server state
  let selectedHistoryIndex = 0;
  let lastActivity = Date.now();
  let countdownTimer = null; // 1s tick while on the config screen
  let refreshTimer = null;   // reloads the iframe while on the display screen
  let modePollTimer = null;  // polls the server for an external "back to config" request

  function fmtRefresh(seconds) {
    const opt = (state?.refresh_options || []).find((o) => o.seconds === seconds);
    return opt ? opt.label : `${seconds}s`;
  }

  // ---- networking -----------------------------------------------------

  async function fetchState() {
    const res = await fetch("/api/state");
    return res.json();
  }

  async function launch(url, refresh) {
    clearError();
    if (!url || !url.trim()) {
      showError("Skriv inn en URL først.");
      return;
    }
    try {
      const res = await fetch("/api/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, refresh }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        showError(body.error || `Kunne ikke starte visning (HTTP ${res.status})`);
        return;
      }
      state = await res.json();
      render();
    } catch (err) {
      console.error("kiosk-rpi: launch() failed", err);
      showError("Fikk ikke kontakt med kiosk-backenden - kjører app.py fortsatt?");
    }
  }

  // ---- config screen ----------------------------------------------------

  function buildRefreshOptions() {
    refreshSelect.innerHTML = "";
    for (const opt of state.refresh_options) {
      const el = document.createElement("option");
      el.value = String(opt.seconds);
      el.textContent = opt.label;
      refreshSelect.appendChild(el);
    }
  }

  function buildHistoryList() {
    historyList.innerHTML = "";
    if (!state.history.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "Ingen URL-er brukt ennå.";
      historyList.appendChild(empty);
      return;
    }
    state.history.forEach((item, i) => {
      const row = document.createElement("div");
      row.className = "history-item" + (i === selectedHistoryIndex ? " selected" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === selectedHistoryIndex ? "true" : "false");

      const url = document.createElement("span");
      url.className = "url";
      url.textContent = item.url;

      const refresh = document.createElement("span");
      refresh.className = "refresh";
      refresh.textContent = fmtRefresh(item.refresh);

      row.append(url, refresh);
      historyList.appendChild(row);
    });
  }

  function highlightHistory() {
    [...historyList.children].forEach((el, i) => {
      el.classList.toggle("selected", i === selectedHistoryIndex);
      el.setAttribute("aria-selected", i === selectedHistoryIndex ? "true" : "false");
    });
  }

  function updateCountdown() {
    if (!state.history.length) {
      countdownEl.textContent = "";
      return;
    }
    const elapsed = (Date.now() - lastActivity) / 1000;
    const remaining = Math.max(0, state.inactivity_timeout - elapsed);
    const last = state.history[0];
    countdownEl.textContent =
      `Starter automatisk om ${Math.ceil(remaining)}s -> ${last.url} (${fmtRefresh(last.refresh)})`;
    if (remaining <= 0) {
      launch(last.url, last.refresh);
    }
  }

  function startConfigTimers() {
    stopConfigTimers();
    lastActivity = Date.now();
    countdownTimer = setInterval(updateCountdown, 1000);
    updateCountdown();
  }

  function stopConfigTimers() {
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = null;
  }

  function noteActivity() {
    lastActivity = Date.now();
  }

  function showConfig() {
    stopDisplayTimers();
    displayScreen.hidden = true;
    configScreen.hidden = false;

    buildRefreshOptions();
    selectedHistoryIndex = 0;
    buildHistoryList();

    urlInput.value = state.current ? state.current.url : "";
    refreshSelect.value = String(state.current ? state.current.refresh : state.default_refresh);

    startConfigTimers();
    urlInput.focus();
    urlInput.select();
  }

  // ---- display screen -----------------------------------------------------

  function reloadFrame(url) {
    const sep = url.includes("?") ? "&" : "?";
    displayFrame.src = `${url}${sep}_kiosk_ts=${Date.now()}`;
  }

  function startDisplayTimers(current) {
    stopDisplayTimers();
    reloadFrame(current.url);
    refreshTimer = setInterval(() => reloadFrame(current.url), current.refresh * 1000);
    modePollTimer = setInterval(async () => {
      try {
        const res = await fetch("/api/mode");
        const body = await res.json();
        if (body.mode === "config") {
          state = await fetchState();
          render();
        }
      } catch (e) {
        // transient network/backend hiccup - try again on the next tick
      }
    }, 2000);
  }

  function stopDisplayTimers() {
    if (refreshTimer) clearInterval(refreshTimer);
    if (modePollTimer) clearInterval(modePollTimer);
    refreshTimer = null;
    modePollTimer = null;
  }

  function showDisplay() {
    stopConfigTimers();
    configScreen.hidden = true;
    displayScreen.hidden = false;
    startDisplayTimers(state.current);
  }

  // ---- top-level render ----------------------------------------------------

  function render() {
    if (state.mode === "display" && state.current) {
      showDisplay();
    } else {
      showConfig();
    }
  }

  // ---- keyboard handling (config screen only needs real logic) ---------

  document.addEventListener("keydown", (e) => {
    noteActivity();

    if (document.activeElement === historyList) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (state.history.length) {
          selectedHistoryIndex = Math.min(selectedHistoryIndex + 1, state.history.length - 1);
          highlightHistory();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (state.history.length) {
          selectedHistoryIndex = Math.max(selectedHistoryIndex - 1, 0);
          highlightHistory();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = state.history[selectedHistoryIndex];
        if (item) launch(item.url, item.refresh);
      }
    }
  });

  // Any typing/clicking also counts as activity (not just keydown, in case
  // someone does plug in a mouse - harmless either way).
  document.addEventListener("input", noteActivity);
  document.addEventListener("click", noteActivity);

  // Covers both "press Enter while the URL field is focused" and "click
  // the Start button" - both are native form-submit triggers, so there's
  // exactly one code path instead of two that could race or double-fire.
  configForm.addEventListener("submit", (e) => {
    e.preventDefault();
    launch(urlInput.value, Number(refreshSelect.value));
  });

  // ---- boot -----------------------------------------------------------

  fetchState()
    .then((s) => {
      state = s;
      render();
    })
    .catch((err) => {
      console.error("kiosk-rpi: initial fetchState() failed", err);
      showError("Fikk ikke hentet status fra kiosk-backenden ved oppstart - kjører app.py?");
    });
})();
