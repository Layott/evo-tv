#!/usr/bin/env bash
# Nightly off-account backup: the database and the server .env, encrypted, to
# Google Drive. Lives at /srv/evotv/backup.sh, called from crontab:
#
#   30 1 * * *   /srv/evotv/backup.sh
#
# Why it exists: in September 2026 the droplet went dark and the only database
# copy lived in the same DigitalOcean account as the database. Everything made
# after 10 August was lost, and so was every secret in .env. This puts a copy
# somewhere DigitalOcean cannot take with it: the EVO TV Google account's Drive.
#
# What it writes, every night, into the backup folder in that Drive ("EVO TV
# backups" when it was made; the owner may move or rename it, see FOLDER_ID_FILE):
#   database/evotv-db-<stamp>.dump.age   pg_dump -Fc of the whole database
#   env/evotv-env-<stamp>.age            /srv/evotv/.env as it stands
#
# Both are encrypted with age to the PUBLIC key in backup-recipient.txt. The
# secret key is not on this box: it is on the owner's laptop
# (LAYO/BACKUPS/evotv/keys/evotv-backup-key.txt) and in their password manager.
# So a leaked Drive, or a leaked droplet, does not leak the users or the keys.
#
# Order matters and is the safety: dump, prove the dump is a real archive,
# encrypt, upload, prove the upload matches byte for byte, and only then prune
# copies older than KEEP_DAYS. Any failure stops the run before the prune, so a
# broken night never deletes a good one.
#
# Restore (the droplet is gone, you are on any machine with age and Postgres 17):
#   1. drive.google.com, signed in as the account that holds the backups, open
#      the backup folder ("EVO TV backups" unless it was renamed),
#      download the newest file from database/ and from env/.
#   2. age -d -i evotv-backup-key.txt -o evotv.dump evotv-db-<stamp>.dump.age
#      age -d -i evotv-backup-key.txt -o env       evotv-env-<stamp>.age
#   3. pg_restore --no-owner --no-privileges --exit-on-error -d <new db url> evotv.dump
#   Full steps: docs/RUNBOOK-new-do-account-2026-11-30.md, Part 7.
#
# Manual run: /srv/evotv/backup.sh. Logs: journalctl -t evotv-backup.
# BACKUP_DB_URL overrides the database address; it exists so a failed dump can
# be proved to delete nothing (security/backups.md).

set -euo pipefail
umask 077

ENV_FILE=/srv/evotv/.env
RECIPIENT_FILE=/srv/evotv/backup-recipient.txt
RCLONE_CONF_DIR=/root/.config/rclone
# The Drive folder is pinned by its ID, not its name, so the owner can move it
# into any folder of theirs, or rename it, and the backups follow. rclone holds
# only the drive.file permission: it cannot see or write into a folder the owner
# made, only into one it made itself, so "pick a folder" means "move ours".
# Without the ID file it falls back to "EVO TV backups" at the top of My Drive,
# which is where a fresh token puts it (then write that folder's ID here).
FOLDER_ID_FILE=/srv/evotv/backup-drive-folder.txt
if [ -s "$FOLDER_ID_FILE" ]; then
	REMOTE="gdrive,root_folder_id=$(tr -d ' \r\n' < "$FOLDER_ID_FILE"):"
else
	REMOTE="gdrive:EVO TV backups/"
fi
LOCAL_DIR=/var/backups/evotv
STATUS_FILE="$LOCAL_DIR/last-success"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
LOCAL_KEEP_DAYS=7
# A real dump of this schema listed 527 entries on 3 December 2026 (78 tables,
# their data, indexes, constraints, sequences). Fewer than 200 means pg_dump
# wrote something that is not the database.
MIN_TOC_ENTRIES=200
PG_IMAGE=postgres:17-alpine
RCLONE_IMAGE=rclone/rclone:1.71

STAMP="$(date +%Y-%m-%dT%H%M)"
DB_FILE="evotv-db-$STAMP.dump.age"
ENV_COPY="evotv-env-$STAMP.age"

log() { logger -t evotv-backup -- "$*"; printf '%s\n' "$*"; }

WORK="$(mktemp -d /dev/shm/evotv-backup.XXXXXX)"
cleanup() {
	local rc=$?
	rm -rf "$WORK"
	if [ "$rc" -ne 0 ]; then
		log "FAILED (exit $rc), nothing pruned"
	fi
}
trap cleanup EXIT

# One run at a time: a slow upload must not meet the next night's run.
exec 9>/run/evotv-backup.lock
flock -n 9 || { log "another backup is still running"; exit 1; }

rclone() {
	docker run --rm \
		-v "$RCLONE_CONF_DIR:/config/rclone" \
		-v "$LOCAL_DIR:/data:ro" \
		"$RCLONE_IMAGE" "$@"
}

# Read one value from .env without sourcing it (values may hold spaces or <>).
env_value() {
	sed -n "s/^$1=//p" "$ENV_FILE" | head -n1 | tr -d '\r' | sed 's/^"\(.*\)"$/\1/'
}

test -s "$RECIPIENT_FILE" || { log "no recipient in $RECIPIENT_FILE"; exit 1; }
test -s "$RCLONE_CONF_DIR/rclone.conf" || { log "no rclone config in $RCLONE_CONF_DIR"; exit 1; }
mkdir -p "$LOCAL_DIR"

DB_URL="${BACKUP_DB_URL:-$(env_value DATABASE_URL_UNPOOLED)}"
[ -n "$DB_URL" ] || { log "DATABASE_URL_UNPOOLED missing from $ENV_FILE"; exit 1; }

# 1. Dump, into RAM, never onto the disk in the clear.
docker run --rm --network host -e DB_URL="$DB_URL" -v "$WORK:/out" "$PG_IMAGE" \
	sh -c 'pg_dump -Fc -d "$DB_URL" -f /out/db.dump'

# 2. Prove it is a whole archive before anything else trusts it.
toc="$(docker run --rm -v "$WORK:/out:ro" "$PG_IMAGE" pg_restore --list /out/db.dump | grep -vc '^;')"
if [ "$toc" -lt "$MIN_TOC_ENTRIES" ]; then
	log "dump lists only $toc entries (need $MIN_TOC_ENTRIES), refusing it"
	exit 1
fi
dump_bytes="$(stat -c %s "$WORK/db.dump")"

# 3. Encrypt both to the public key. Only the .age files touch the disk.
age -R "$RECIPIENT_FILE" -o "$LOCAL_DIR/$DB_FILE" "$WORK/db.dump"
age -R "$RECIPIENT_FILE" -o "$LOCAL_DIR/$ENV_COPY" "$ENV_FILE"

# 4. Upload, then prove Drive holds exactly these bytes (Drive keeps an MD5).
rclone copyto "/data/$DB_FILE" "${REMOTE}database/$DB_FILE"
rclone copyto "/data/$ENV_COPY" "${REMOTE}env/$ENV_COPY"
for pair in "database/$DB_FILE" "env/$ENV_COPY"; do
	name="${pair#*/}"
	want="$(md5sum "$LOCAL_DIR/$name" | cut -d' ' -f1)"
	got="$(rclone md5sum "${REMOTE}$pair" | cut -d' ' -f1)"
	if [ "$want" != "$got" ]; then
		log "Drive copy of $name does not match (local $want, Drive ${got:-missing})"
		exit 1
	fi
done

# 5. Only now, prune. Deleted outright rather than moved to Drive's trash, so
#    "each backup is deleted after 30 days" (privacy policy) is literally true.
#    The local copies are a convenience and go after a week.
rclone delete --drive-use-trash=false --min-age "${KEEP_DAYS}d" "${REMOTE}database"
rclone delete --drive-use-trash=false --min-age "${KEEP_DAYS}d" "${REMOTE}env"
find "$LOCAL_DIR" -maxdepth 1 -name '*.age' -mtime +"$LOCAL_KEEP_DAYS" -delete

kept="$(rclone lsf "${REMOTE}database" | grep -c '\.dump\.age$' || true)"
printf '%s %s toc=%s dump_bytes=%s drive_copies=%s\n' \
	"$(date -Iseconds)" "$DB_FILE" "$toc" "$dump_bytes" "$kept" > "$STATUS_FILE"
log "backed up $DB_FILE ($dump_bytes bytes, $toc entries) and $ENV_COPY; $kept database copies in Drive"
