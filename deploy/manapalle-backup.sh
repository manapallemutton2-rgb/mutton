#!/bin/sh
# Manapalle Products — daily database backup + housekeeping.
#
# Install on the VPS (as root):
#   cp deploy/manapalle-backup.sh /usr/local/bin/manapalle-backup
#   chmod +x /usr/local/bin/manapalle-backup
#   cp /usr/local/bin/manapalle-backup /etc/cron.daily/manapalle-backup
#   /usr/local/bin/manapalle-backup        # first run: creates a dump now
#   ls -lh /var/backups                    # expect a manapalle-YYYY-MM-DD.dump
#
# Restore (into a scratch database first, always):
#   sudo -u postgres createdb manapalle_restore_test
#   sudo -u postgres pg_restore -d manapalle_restore_test /var/backups/manapalle-YYYY-MM-DD.dump
#
# Off-box copy (optional but strongly recommended — a backup on the same
# disk does not survive disk failure): install rclone once and run its
# interactive `rclone config` yourself to create a remote named "offbox"
# pointing at your Google Drive / S3 bucket. This script then mirrors
# the dumps there automatically whenever that remote exists.

set -eu

mkdir -p /var/backups

# Nightly dump, custom format (compressed, selective restore).
sudo -u postgres pg_dump -Fc manapalle > "/var/backups/manapalle-$(date +%F).dump"

# Keep two weeks of local dumps.
find /var/backups -name 'manapalle-*.dump' -mtime +14 -delete

# Abandoned online checkouts accumulate in pending_orders forever;
# anything older than 30 days can never complete usefully.
sudo -u postgres psql manapalle -v ON_ERROR_STOP=1 -c \
  "DELETE FROM pending_orders WHERE created_at < now() - interval '30 days'" >/dev/null

# Mirror off-box when rclone is installed AND an "offbox:" remote exists.
if command -v rclone >/dev/null 2>&1 && rclone listremotes 2>/dev/null | grep -q '^offbox:'; then
  rclone copy /var/backups offbox:manapalle-backups --max-depth 1 || true
fi
