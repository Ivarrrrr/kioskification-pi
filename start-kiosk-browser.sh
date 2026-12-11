#!/bin/sh
# Starts a bare X server (no window manager - chromium's own --kiosk flag
# already takes the whole screen, so we don't need one) running nothing but
# Chromium pointed at the local backend. Launched by kiosk-browser.service.
#
# If your Pi OS image defaults to Wayland/labwc (Raspberry Pi OS Bookworm's
# default desktop) rather than X11, either switch to X11 via
# `sudo raspi-config` (Advanced Options -> Wayland -> X11), or adapt this
# script to labwc's own kiosk/autostart mechanism instead - see README.md.
#
# Target hardware is a Raspberry Pi 2 Model B v1.1 - quad-core Cortex-A7 @
# 900MHz, 1GB RAM, 32-bit only (no ARMv8, so no 64-bit Pi OS here). Chromium
# is a genuinely heavy browser for that hardware, so most of the flags below
# exist purely to claw back RAM/CPU rather than for anything kiosk-specific:
# see README.md's "Ytelse på Raspberry Pi 2" section for the full picture
# (swap, GPU memory split, and a lighter-browser fallback if this still
# feels too slow for your particular page).
set -eu

CHROMIUM_BIN=chromium-browser
command -v "$CHROMIUM_BIN" >/dev/null 2>&1 || CHROMIUM_BIN=chromium

exec xinit "$CHROMIUM_BIN" \
  --kiosk \
  --noerrdialogs \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --disable-translate \
  --disable-features=TranslateUI \
  --check-for-update-interval=31536000 \
  --overscroll-history-navigation=0 \
  --incognito \
  --no-first-run \
  --disable-sync \
  --disable-background-networking \
  --disable-extensions \
  --disable-component-update \
  --metrics-recording-only \
  --mute-audio \
  --disk-cache-size=1 \
  --disable-dev-shm-usage \
  --js-flags="--max-old-space-size=160" \
  http://localhost:8080 \
  -- :0 vt1 -nocursor
