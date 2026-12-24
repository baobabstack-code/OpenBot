#!/usr/bin/env bash
# Backs up what can't be made again: OpenBot's database, the Bots' workspace, and the Baobab
# services' state and media. Writes one dated set to ./backups (or $1) and keeps the newest 14 sets.
# Run it daily from cron (the folder must exist before cron opens the log):
#
#   0 3 * * * cd /opt/openbot/deploy/baobab && mkdir -p backups && ./backup.sh >> backups/backup.log 2>&1
#
# Works with the plain setup (docker compose here) and under Coolify, which names containers and
# volumes its own way: everything is found by the baobab.openbot.* labels this repository's Compose
# files put on OpenBot's own containers and volumes, so another app on the same server, even one with
# a service called postgres, is never touched.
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

part() { docker ps -q --filter "label=baobab.openbot.part=$1"; }
postgres="$(part postgres | head -1)"
if [ -z "$postgres" ]; then
  echo "OpenBot's database isn't running (no container labelled baobab.openbot.part=postgres)." >&2
  exit 1
fi

# A name no other run shares, even two in the same second.
stamp="$(date -u +%Y-%m-%dT%H%M%SZ)-$$"
set_dir="$out/$stamp"
tmp="$out/.$stamp.partial"
mkdir -p "$tmp"

# What writes state beside the database is paused while both are saved, so the set matches: the two
# workers (a Bot asked between the database and their state would be marked done in one and missing
# from the other) and media (a finished video's record and file are written one after the other).
# Only those running now are paused, and they are started again whatever happens.
paused=()
for p in first-plan evals-sync media; do
  for id in $(part "$p"); do paused+=("$id"); done
done
resume() { [ ${#paused[@]} -eq 0 ] || docker start "${paused[@]}" >/dev/null; }
trap resume EXIT
[ ${#paused[@]} -eq 0 ] || docker stop "${paused[@]}" >/dev/null

docker exec -i "$postgres" pg_dump -U openbot -d openbot --format=custom > "$tmp/openbot.dump"
for volume in openbot-workspace first-plan-state evals-sync-state media-data; do
  name="$(docker volume ls -q --filter "label=baobab.openbot.volume=$volume" | head -1)"
  [ -n "$name" ] || continue
  docker run --rm -v "$name":/data:ro -v "$tmp":/out alpine \
    tar -czf "/out/$volume.tar.gz" -C /data .
done

# A deploy (Coolify redeploying a resource) can start a new worker or media while this runs. If any is
# running now, the set may not match, so it is thrown away rather than kept looking whole.
for p in first-plan evals-sync media; do
  if [ -n "$(part "$p")" ]; then
    rm -rf "$tmp"
    echo "$p started again during the backup (a deploy?); nothing was kept. Run it again." >&2
    exit 1
  fi
done

resume
trap - EXIT

# Only a set that finished whole gets its dated name: a run cut short leaves a .partial folder,
# which is never mistaken for a backup and is cleared by the next run.
mv "$tmp" "$set_dir"
find "$out" -maxdepth 1 -name '.*.partial' -type d ! -name ".$stamp.partial" -exec rm -rf {} +
ls -1dt "$out"/20*/ 2>/dev/null | tail -n +$((keep + 1)) | xargs -r rm -rf
echo "Backed up to $set_dir."
