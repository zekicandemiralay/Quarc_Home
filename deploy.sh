#!/usr/bin/env bash
# Usage: bash deploy.sh
# Pulls the latest code and rebuilds the service. Also picks up config.json edits.

set -e
cd "$(dirname "$0")"

if [ ! -f config.json ]; then
  echo "config.json is missing: cp config.example.json config.json, then fill it in." >&2
  exit 1
fi

git pull
docker compose up -d --build --force-recreate

# A bad config makes the container exit and restart, so look at what it said.
sleep 3
docker compose ps
docker compose logs --tail 5

echo "Done. First time only, add HTTPS on the tailnet: sudo tailscale serve --bg 4100"
