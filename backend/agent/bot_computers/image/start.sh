#!/bin/sh
# Start the bot's desktop: a virtual screen, a window manager, VNC and the noVNC web viewer.
set -eu
: "${VNC_PASSWORD:?VNC_PASSWORD is required}"
mkdir -p "$HOME/.vnc"
x11vnc -storepasswd "$VNC_PASSWORD" "$HOME/.vnc/passwd" >/dev/null 2>&1
Xvfb :1 -screen 0 "${SCREEN:-1280x800x24}" -nolisten tcp &
sleep 1
fluxbox >/dev/null 2>&1 &
x11vnc -display :1 -rfbauth "$HOME/.vnc/passwd" -localhost -forever -shared -quiet -rfbport 5900 &
# Chromium opens with the desktop so the bot's browser is always visible on its screen.
botctl ensure-browser >/dev/null 2>&1 || true
exec websockify --web /usr/share/novnc 6080 localhost:5900
