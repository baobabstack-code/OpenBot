#!/usr/bin/env bash
# Builds Baobab Stack's two images on this server: OpenBot with the fork's app and the
# small-business package, at the server tag backend-images.env pins, and the Baobab services.
# Needs only Docker: the app is built inside the image build.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"

# The one server tag this checkout runs, so the app is built against the server it runs on.
OPENBOT_BACKEND_TAG="$(sed -n 's/^OPENBOT_BACKEND_TAG=//p' "$root/backend-images.env" | tail -1)"
if [ -z "$OPENBOT_BACKEND_TAG" ]; then
  echo "backend-images.env names no OPENBOT_BACKEND_TAG." >&2
  exit 1
fi
export OPENBOT_BACKEND_TAG

# .env holds every secret: only its owner may read it.
if [ ! -f "$here/.env" ]; then
  echo "No .env here. Copy .env.example to .env and fill it in first (README.md, step 4)." >&2
  exit 1
fi
chmod 600 "$here/.env"
# The database password goes into a connection address as it is, where / @ : and the like break it.
pg_password="$(sed -n 's/^POSTGRES_PASSWORD=//p' "$here/.env" | tail -1)"
if ! printf '%s' "$pg_password" | grep -Eq '^[A-Za-z0-9_-]{16,}$'; then
  echo "POSTGRES_PASSWORD must be at least 16 letters, digits, - or _. Make one with: openssl rand -hex 24" >&2
  exit 1
fi

cd "$here"
docker compose build openbot
docker build -f services.Dockerfile -t baobab-services:local "$root"
echo "Built baobab-openbot:local (OpenBot $OPENBOT_BACKEND_TAG) and baobab-services:local."
