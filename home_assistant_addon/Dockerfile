# VacMITM as a Home Assistant app (add-on): the server and the page with the map in one container.
# Home Assistant builds this on the owner's device and only hands over this folder, so the rest of VacMITM comes from GitHub.
# The two Dockerfiles for Windows are ../Dockerfile and ../map_page/Dockerfile. Change something there? Then change it here too.

# ---- The rest of VacMITM, at the commit this was tested with ----
FROM python:3.11-slim AS source
ARG VACMITM_COMMIT=29784e5569ca94333923e60d319ac531748f9d4a
ARG VACMITM_SOURCE=https://github.com/carefulcobbler999/VacMITM/archive/${VACMITM_COMMIT}.tar.gz
ADD ${VACMITM_SOURCE} /tmp/vacmitm.tar.gz
RUN mkdir /source \
  && tar -xzf /tmp/vacmitm.tar.gz --strip-components=1 -C /source \
  && cp -r /source/map_page/localrock-web /app \
  && python /source/map_page/adapt.py /app /source/map_page/vacmitm.css /source/map_page/page

# ---- The page with the map ----
FROM node:24-slim AS map
WORKDIR /app
COPY --from=source /source/map_page/libraries/ ./
RUN npm ci
COPY --from=source /app ./
COPY --from=source /source/map_page/libraries/ ./
RUN npm run build \
  && npm prune --omit=dev

# ---- What runs ----
FROM python:3.11-slim
ARG BUILD_VERSION=dev
ARG BUILD_ARCH=amd64
LABEL io.hass.version="${BUILD_VERSION}" \
  io.hass.type="app" \
  io.hass.arch="${BUILD_ARCH}" \
  org.opencontainers.image.source="https://github.com/carefulcobbler999/VacMITM" \
  org.opencontainers.image.licenses="MIT"

RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libatomic1 \
    libstdc++6 \
    mosquitto \
    openssl \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /opt/acme.sh \
  && curl -fsSL https://github.com/acmesh-official/acme.sh/archive/refs/tags/3.1.6.tar.gz \
  | tar -xz --strip-components=1 -C /opt/acme.sh \
  && chmod +x /opt/acme.sh/acme.sh \
  && ln -sf /opt/acme.sh/acme.sh /usr/local/bin/acme.sh

WORKDIR /app
COPY --from=source /source/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY --from=source /source/pyproject.toml /source/README.md ./
COPY --from=source /source/src ./src
COPY --from=source /source/start_onboarding_gui.py /source/onboarding_shared.py /source/ui.html ./tool/
COPY --from=source /source/pairing ./tool/pairing
RUN pip install --no-cache-dir --no-deps /app

COPY --from=map /usr/local/bin/node /usr/local/bin/node
COPY --from=map /app/package.json ./map/
COPY --from=map /app/node_modules ./map/node_modules
COPY --from=map /app/dist ./map/dist
COPY --from=source /source/map_page/localrock-web/LICENSE ./map/

COPY start.py ./

# VACMITM_HOME_ASSISTANT makes the dashboard say where things are in Home Assistant. The two halves find each other at 127.0.0.1.
ENV PYTHONUNBUFFERED=1 \
  ROBOROCK_SERVER_TOOL_DIR=/app/tool \
  VACMITM_HOME_ASSISTANT=1 \
  VACMITM_MAP_URL=http://127.0.0.1:8080 \
  VACMITM_SERVER_NAME=127.0.0.1

CMD ["python", "/app/start.py"]
