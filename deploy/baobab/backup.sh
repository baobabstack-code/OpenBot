#!/usr/bin/env bash
# Backs up what can't be made again: OpenBot's database, the Bots' workspace, and the Baobab
# services' state and media. Writes one dated set to ./backups (or $1) and keeps the newest 14 sets.
# Run it daily from cron (the folder must exist before cron opens the log):
#
#   0 3 * * * cd /opt/openbot/deploy/baobab && mkdir -p backups && ./backup.sh >> backups/backup.log 2>&1
#
# Works with the plain setup (docker compose here) and under Coolify, which names containers and
# volumes its own way: everything is found by the labels Compose puts on it. OpenBot's database is
# the postgres in the same Compose project as the openbot service, so another app's postgres on the
# same server is never touched.
#
# Copy the backups folder off the server too: a backup on the same disk is gone with the disk.
# README.md says how to restore one.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/backups}"
keep=14
mkdir -p "$out"

# One backup at a time: two at once would write over each other.
exec 9>"$out/.backup.lock"
if ! flock -n 9; then
  echo "Another backup is running; not starting a second." >&2
  exit 1
fi

openbot="$(docker ps -aq --filter "label=com.docker.compose.service=openbot" | head -1)"
if [ -z "$openbot" ]; then
  echo "No OpenBot container on this server." >&2
  exit 1
fi
project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$openbot")"
postgres="$(docker ps -q --filter "label=com.docker.compose.project=$project" \
  --filter "label=com.docker.compose.service=postgres" | head -1)"
if [ -z "$postgres" ]; then
  echo "OpenBot's database (project $project) isn't running." >&2
  exit 1
fi

# A name no other run shares, even two in the same second.
stamp="$(date -u +%Y-%m-%dT%H%M%SZ)-$$"
set_dir="$out/$stamp"
tmp="$out/.$stamp.partial"
mkdir -p "$tmp"

# The workers that keep state beside the database are paused while both are saved, so the state
# files match the database: a Bot asked between the two would otherwise be marked done in one and
# missing from the other. Only those running now are paused, and they are started again whatever
# happens.
workers=()
for w in first-plan evals-sync; do
  for id in $(docker ps -q --filter "label=com.docker.compose.service=$w"); do workers+=("$id"); done
done
resume() { [ ${#workers[@]} -eq 0 ] || docker start "${workers[@]}" >/dev/null; }
trap resume EXIT
[ ${#workers[@]} -eq 0 ] || docker stop "${workers[@]}" >/dev/null

docker exec -i "$postgres" pg_dump -U openbot -d openbot --format=custom > "$tmp/openbot.dump"
for volume in openbot-workspace first-plan-state evals-sync-state media-data; do
  name="$(docker volume ls -q --filter "label=com.docker.compose.volume=$volume" | head -1)"
  [ -n "$name" ] || continue
  docker run --rm -v "$name":/data:ro -v "$tmp":/out alpine \
    tar -czf "/out/$volume.tar.gz" -C /data .
done

resume
trap - EXIT

# Only a set that finished whole gets its dated name: a run cut short leaves a .partial folder,
# which is never mistaken for a backup and is cleared by the next run.
mv "$tmp" "$set_dir"
find "$out" -maxdepth 1 -name '.*.partial' -type d ! -name ".$stamp.partial" -exec rm -rf {} +
ls -1dt "$out"/20*/ 2>/dev/null | tail -n +$((keep + 1)) | xargs -r rm -rf
echo "Backed up to $set_dir."
