#!/usr/bin/env python3
"""
kiosk-rpi backend - a tiny Flask app that is the whole "brain" of the kiosk.

The Raspberry Pi boots a browser in kiosk mode pointed at this app
(http://localhost:8080/). This app serves a single page that is either
showing:

  - the CONFIG screen: a keyboard-only menu to type/pick a URL and a
    refresh rate, with a 60s inactivity timeout that falls through to
    whatever was shown last, or
  - the DISPLAY screen: a full-viewport iframe showing the chosen URL,
    reloaded on a timer.

Which one is showing is just one word of server-side state (`MODE`), kept
in memory only - NOT written to disk. That's deliberate: every time this
process starts (i.e. every time the Pi boots, since systemd starts it at
boot - see kiosk-app.service) MODE resets to "config", so the kiosk always
boots into the menu as required. The URL *history* (last 10 URLs with the
refresh rate remembered for each) is the only thing persisted to disk, in
HISTORY_FILE, so it survives reboots.

Try it on a Mac first, no Pi needed:

    python3 -m venv venv && source venv/bin/activate
    pip install flask
    python3 app.py
    # open http://localhost:8080 in a normal browser

See README.md for the full Raspberry Pi deployment (systemd units,
dedicated low-priv user, autologin into a kiosk browser, and the onsite
hotkey that reopens this menu without needing a keyboard shortcut inside
whatever external site is on screen).
"""
import json
import os
import re
import threading
from pathlib import Path

from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

# This runs on a single local kiosk, not behind a CDN or any real traffic -
# so there's no reason to let the browser cache index.html/app.js/style.css
# at all. Without this, editing app.js/style.css and reloading the page can
# silently keep serving the *old* cached copy (a classic source of "I fixed
# it but it still doesn't work" confusion during development).
@app.after_request
def _no_cache(response):
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response

# Where the URL history is persisted. Overridable via env var so the Pi
# deployment can point this at e.g. /opt/kiosk-rpi/state/history.json
# (see kiosk-app.service) while local testing just uses ./state/ next to
# this file.
STATE_DIR = Path(os.environ.get("KIOSK_STATE_DIR", Path(__file__).parent / "state"))
HISTORY_FILE = STATE_DIR / "history.json"

# The five refresh choices the config screen offers, in seconds, with the
# label shown in the UI. Order here is the order shown on screen.
REFRESH_OPTIONS = [
    {"seconds": 10, "label": "10 sek"},
    {"seconds": 30, "label": "30 sek"},
    {"seconds": 60, "label": "1 min"},
    {"seconds": 300, "label": "5 min"},
    {"seconds": 1800, "label": "30 min"},
]
VALID_REFRESH_SECONDS = {o["seconds"] for o in REFRESH_OPTIONS}
DEFAULT_REFRESH_SECONDS = 60  # "1 min" - the spec's default
MAX_HISTORY = 10
INACTIVITY_TIMEOUT_SECONDS = 60  # kept in sync with static/app.js

_lock = threading.Lock()

# In-memory only - resets to "config" every time the process starts, which
# is exactly the "always boot first into the menu" behaviour we want.
MODE = "config"
# The currently (or most recently) displayed url/refresh, mirrors
# history[0] once anything has ever been launched. None until then.
CURRENT = None


def _load_history():
    if not HISTORY_FILE.exists():
        return []
    try:
        data = json.loads(HISTORY_FILE.read_text())
        if isinstance(data, list):
            return data
    except (json.JSONDecodeError, OSError):
        pass
    return []


def _save_history(history):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = HISTORY_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(history, indent=2, ensure_ascii=False))
    tmp.replace(HISTORY_FILE)  # atomic on the same filesystem


HISTORY = _load_history()
if HISTORY:
    CURRENT = {"url": HISTORY[0]["url"], "refresh": HISTORY[0]["refresh"]}


def _normalize_url(raw):
    raw = raw.strip()
    if not raw:
        return None
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", raw):
        raw = "http://" + raw
    return raw


def _public_state():
    return {
        "mode": MODE,
        "current": CURRENT,
        "history": HISTORY,
        "refresh_options": REFRESH_OPTIONS,
        "default_refresh": DEFAULT_REFRESH_SECONDS,
        "inactivity_timeout": INACTIVITY_TIMEOUT_SECONDS,
    }


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/state")
def api_state():
    with _lock:
        return jsonify(_public_state())


@app.route("/api/mode")
def api_mode_get():
    # Lightweight endpoint for the display screen to poll - avoids shipping
    # the whole history/refresh-options payload every couple of seconds.
    with _lock:
        return jsonify({"mode": MODE})


@app.route("/api/mode", methods=["POST"])
def api_mode_post():
    """Force the kiosk back to the config menu.

    This is what the onsite hotkey calls (see actkbd.conf) so someone
    standing in front of the screen with just a keyboard can reopen the
    menu and change the URL, without needing physical access to whatever
    is currently on screen (which may not even accept keyboard focus).
    """
    global MODE
    payload = request.get_json(silent=True) or {}
    if payload.get("mode") != "config":
        return jsonify({"error": "only {'mode': 'config'} is supported"}), 400
    with _lock:
        MODE = "config"
        return jsonify(_public_state())


@app.route("/api/launch", methods=["POST"])
def api_launch():
    """Record a URL+refresh choice and switch the kiosk to display it."""
    global MODE, CURRENT, HISTORY
    payload = request.get_json(silent=True) or {}
    url = _normalize_url(str(payload.get("url", "")))
    refresh = payload.get("refresh", DEFAULT_REFRESH_SECONDS)

    if not url:
        return jsonify({"error": "url is required"}), 400
    try:
        refresh = int(refresh)
    except (TypeError, ValueError):
        return jsonify({"error": "refresh must be a number of seconds"}), 400
    if refresh not in VALID_REFRESH_SECONDS:
        return jsonify({"error": f"refresh must be one of {sorted(VALID_REFRESH_SECONDS)}"}), 400

    with _lock:
        # Move-to-front: drop any existing entry for this exact URL, then
        # put the new/updated entry at the top. Caps the list at 10.
        HISTORY = [h for h in HISTORY if h["url"] != url]
        HISTORY.insert(0, {"url": url, "refresh": refresh})
        HISTORY = HISTORY[:MAX_HISTORY]
        _save_history(HISTORY)

        CURRENT = {"url": url, "refresh": refresh}
        MODE = "display"
        return jsonify(_public_state())


if __name__ == "__main__":
    # debug=False on purpose - this runs unattended on a kiosk, we don't
    # want the Werkzeug debugger or auto-reloader in that context. On a
    # Mac for testing it's still perfectly fine to hit with a browser.
    app.run(host="0.0.0.0", port=int(os.environ.get("KIOSK_PORT", 8080)), debug=False)
