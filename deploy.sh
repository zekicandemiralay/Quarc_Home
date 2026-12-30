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

# A bad config makes the container exit and restart, so check that it got going.
sleep 3
if ! docker compose logs home | grep -q "listening on"; then
  docker compose logs --tail 5
  echo "NOT running: fix what it says above, then run this again." >&2
  exit 1
fi

echo "Running. First time only, add HTTPS on the tailnet: sudo tailscale serve --bg 4100"
