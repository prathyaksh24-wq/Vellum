# Each Vellum bot gets its own computer: a small Linux desktop in a container on the user's PC.
# The screen is served by noVNC on port 6080 inside the container; Vellum publishes it on 127.0.0.1 only.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 DISPLAY=:1
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb fluxbox x11vnc novnc websockify xdotool \
      chromium fonts-dejavu fonts-noto-color-emoji \
      python3 python3-websocket ca-certificates curl procps tini \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 --shell /bin/bash bot \
 && mkdir -p /workspace && chown bot:bot /workspace

COPY start.sh /usr/local/bin/start-computer
COPY botctl.py /usr/local/bin/botctl
RUN chmod 0755 /usr/local/bin/start-computer /usr/local/bin/botctl

USER bot
WORKDIR /workspace
EXPOSE 6080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/start-computer"]
