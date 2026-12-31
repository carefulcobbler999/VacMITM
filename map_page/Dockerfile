# Map & cleaning: VacMITM's own page on top of LocalRock Web by Sidon Kodraliu (MIT license). README.md here says how.

# ---- Adapt: put VacMITM's changes into a copy of LocalRock Web ----
FROM python:3.11-slim AS adapted
COPY localrock-web /app
COPY adapt.py vacmitm.css /adapt/
COPY page /adapt/page
RUN python /adapt/adapt.py /app /adapt/vacmitm.css /adapt/page

# ---- Build: compile its server and bundle the page ----
FROM node:24-alpine AS build
WORKDIR /app
# libraries/ is LocalRock Web's own list, with newer versions of the ones that have known security holes.
COPY libraries/ ./
RUN npm ci
COPY --from=adapted /app ./
# Copied again, because the line above brought back LocalRock Web's own list.
COPY libraries/ ./
RUN npm run build

# ---- Run: only what's needed ----
FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/DonSidro/LocalRock-Web" \
  org.opencontainers.image.description="LocalRock Web, adapted to be the Map & cleaning page of VacMITM" \
  org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 LOCALROCK_DATA_DIR=/app/data
WORKDIR /app
COPY libraries/ ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY localrock-web/LICENSE ./
# LocalRock Web's own start script hands the data folder to a user without rights, and runs the server as that user.
RUN apk add --no-cache su-exec && mkdir -p /app/data
COPY --chmod=755 localrock-web/docker-entrypoint.sh start.sh /usr/local/bin/
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/auth').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["start.sh"]
CMD ["node", "dist/server/server/index.js"]
