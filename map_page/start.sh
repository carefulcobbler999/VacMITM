#!/bin/sh
# Waits for the key that VacMITM writes on its first start. Then LocalRock Web only opens for whoever has that key, which is VacMITM.
set -e
KEY="${LOCALROCK_DATA_DIR:-/app/data}/key"
until [ -s "$KEY" ]; do sleep 1; done
LOCALROCK_PASSWORD="$(cat "$KEY")"
export LOCALROCK_PASSWORD
exec docker-entrypoint.sh "$@"
