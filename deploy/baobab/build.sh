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

cd "$here"
docker compose build openbot
docker build -f services.Dockerfile -t baobab-services:local "$root"
echo "Built baobab-openbot:local (OpenBot $OPENBOT_BACKEND_TAG) and baobab-services:local."
