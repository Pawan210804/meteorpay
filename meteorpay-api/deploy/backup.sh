#!/usr/bin/env bash
# Nightly SQLite backup for the systemd/VPS deployment.
#
# Install:
#   sudo install -m 755 meteorpay-api/deploy/backup.sh /usr/local/bin/xpay-backup
#
# Cron as the service user (keeps ownership correct):
#   sudo crontab -u meteorpay -e
#   15 3 * * * /usr/local/bin/xpay-backup
#
# Restore:
#   sudo systemctl stop meteorpay
#   sudo cp /var/backups/xpay/<file>.db /var/lib/meteorpay/meteorpay.db
#   sudo rm -f /var/lib/meteorpay/meteorpay.db-wal /var/lib/meteorpay/meteorpay.db-shm
#   sudo chown meteorpay:meteorpay /var/lib/meteorpay/meteorpay.db
#   sudo systemctl start meteorpay
#
# The API does not need to be stopped while this runs: backup.js uses
# VACUUM INTO, which produces a consistent copy under a read lock.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/meteorpay/meteorpay-api}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/xpay}"
KEEP_DAYS="${KEEP_DAYS:-14}"

cd "$APP_DIR"
mkdir -p "$BACKUP_DIR"

# config.js loads .env itself, so no environment juggling is needed here.
node src/scripts/backup.js "$BACKUP_DIR/xpay-$(date +%F-%H%M).db"

# Keep the directory small; the boot disk is only 46 GB on a free VM.
find "$BACKUP_DIR" -name 'xpay-*.db' -type f -mtime +"$KEEP_DAYS" -delete
echo "backups kept: $(find "$BACKUP_DIR" -name 'xpay-*.db' -type f | wc -l)"
