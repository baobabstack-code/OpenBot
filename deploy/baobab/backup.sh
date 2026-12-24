#!/usr/bin/env bash
# Backs up what can't be made again: OpenBot's database, and the Baobab services' state and media.
# Writes dated files to ./backups (or $1) and keeps the newest 14 of each. Run it daily from cron:
#
#   0 3 * * * cd /opt/openbot/deploy/baobab && ./backup.sh >> backups/backup.log 2>&1
#
# Copy the backups folder off the server too: a backup on the same disk is gone with the disk.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/backups}"
keep=14
mkdir -p "$out"
stamp="$(date -u +%Y-%m-%dT%H%M%SZ)"

cd "$here"
docker compose exec -T postgres pg_dump -U openbot -d openbot --format=custom \
  > "$out/openbot-$stamp.dump"
docker run --rm -v baobab_baobab-state:/data:ro -v "$out":/out alpine \
  tar -czf "/out/baobab-state-$stamp.tar.gz" -C /data .

for kind in openbot baobab-state; do
  ls -1t "$out"/"$kind"-* 2>/dev/null | tail -n +$((keep + 1)) | xargs -r rm -f
done
echo "Backed up to $out ($stamp)."
