FROM python:3.11-slim

LABEL org.opencontainers.image.source="https://github.com/python-roborock/local_roborock_server" \
  org.opencontainers.image.description="Private Roborock HTTPS and MQTT stack for local LAN use" \
  org.opencontainers.image.licenses="MIT"

RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    coturn \
    mosquitto \
    openssl \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /opt/acme.sh \
  && curl -fsSL https://github.com/acmesh-official/acme.sh/archive/refs/tags/3.1.6.tar.gz \
  | tar -xz --strip-components=1 -C /opt/acme.sh \
  && chmod +x /opt/acme.sh/acme.sh \
  && ln -sf /opt/acme.sh/acme.sh /usr/local/bin/acme.sh

WORKDIR /app

# Every install gets the same tested library versions. The first lines of requirements.txt say how to update them.
COPY requirements.txt /app/
RUN pip install --no-cache-dir -r requirements.txt

COPY pyproject.toml README.md /app/
COPY src /app/src
# The dashboard offers these as a download for pairing a vacuum from a second computer.
COPY start_onboarding_gui.py onboarding_shared.py ui.html /app/tool/
COPY pairing /app/tool/pairing
ENV ROBOROCK_SERVER_TOOL_DIR=/app/tool

RUN pip install --no-cache-dir --no-deps /app

EXPOSE 555 8881 3478/udp

CMD ["python", "-m", "roborock_local_server.container_entrypoint"]
