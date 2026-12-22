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
# Media (owner, 22 December 2026: replays "are kept forever", then "Use the Google
# drive for now"): after the database, every file in the Spaces bucket (replays,
# uploads, thumbnails, ads) is copied into media/ in the same folder, under the
# same key it has in the bucket. Copy only: nothing in media/ is ever deleted or
# overwritten by this, so a file deleted from the bucket by mistake, or by a
# leaked key, survives here. Not encrypted: every object in the bucket is already
# public on the CDN. A media problem is logged loudly and recorded in
# media-last, but never fails the run: the database copy is the one that matters
# most and has already been proved by then.
#   Restore: rclone copy "<drive folder>/media" spaces:<bucket> --s3-acl public-read
#   (the database restore brings back the rows that point at these keys).
#
#   BACKUP_PART=media /srv/evotv/backup.sh    the media step alone, for a test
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

BACKUP_PART="${BACKUP_PART:-all}"
MEDIA_STATUS_FILE="$LOCAL_DIR/media-last"
# Leave this much of the Drive free whatever happens: it also holds the owner's own files.
MEDIA_DRIVE_MARGIN_BYTES=$((20 * 1024 * 1024 * 1024))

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

# rclone with the bucket as a second remote, `spaces:`. The keys reach the
# container as environment variables named here and read from this shell, so they
# never appear in a process listing or on a command line.
rclone_media() {
	docker run --rm \
		-v "$RCLONE_CONF_DIR:/config/rclone" \
		-e RCLONE_CONFIG_SPACES_TYPE=s3 \
		-e RCLONE_CONFIG_SPACES_PROVIDER=DigitalOcean \
		-e RCLONE_CONFIG_SPACES_ENDPOINT \
		-e RCLONE_CONFIG_SPACES_ACCESS_KEY_ID \
		-e RCLONE_CONFIG_SPACES_SECRET_ACCESS_KEY \
		"$RCLONE_IMAGE" "$@"
}

json_number() { # json_number <field> reads {"field": 123} from stdin
	tr -d ' \n\t' | sed -n "s/.*\"$1\":\([0-9]*\).*/\1/p"
}

media_backup() {
	local bucket region bucket_bytes copied_bytes free_bytes need room rc missing
	bucket="$(env_value SPACES_BUCKET)"
	region="$(env_value SPACES_REGION)"
	export RCLONE_CONFIG_SPACES_ENDPOINT="${region:-fra1}.digitaloceanspaces.com"
	export RCLONE_CONFIG_SPACES_ACCESS_KEY_ID="$(env_value SPACES_KEY)"
	export RCLONE_CONFIG_SPACES_SECRET_ACCESS_KEY="$(env_value SPACES_SECRET)"
	if [ -z "$bucket" ] || [ -z "$RCLONE_CONFIG_SPACES_ACCESS_KEY_ID" ]; then
		log "MEDIA skipped: SPACES_BUCKET or SPACES_KEY missing from $ENV_FILE"
		return 1
	fi

	# Room first. The account's Drive is shared with everything else in it, so the
	# copy never takes the last MEDIA_DRIVE_MARGIN_BYTES; past that it copies what
	# fits and says so on every run until somebody makes room.
	bucket_bytes="$(rclone_media size "spaces:$bucket" --json | json_number bytes)"
	copied_bytes="$(rclone_media size "${REMOTE}media" --json 2>/dev/null | json_number bytes)"
	free_bytes="$(rclone_media about "$REMOTE" --json | json_number free)"
	need=$(( ${bucket_bytes:-0} - ${copied_bytes:-0} ))
	[ "$need" -lt 0 ] && need=0
	room=$(( ${free_bytes:-0} - MEDIA_DRIVE_MARGIN_BYTES ))
	local limit=()
	if [ "$need" -gt "$room" ]; then
		log "MEDIA DRIVE NEARLY FULL: $need bytes to copy, $room usable; copying what fits, the rest waits for room"
		[ "$room" -le 0 ] && { printf '%s FULL need=%s free=%s\n' "$(date -Iseconds)" "$need" "$free_bytes" > "$MEDIA_STATUS_FILE"; return 1; }
		limit=(--max-transfer "$room" --cutoff-mode soft)
	fi

	# copy, not sync: never deletes and never overwrites in Drive. Drive allows a
	# few new files a second, hence the pacing; a replay is many 2 s segments.
	rclone_media copy "spaces:$bucket" "${REMOTE}media" \
		--ignore-existing --transfers 4 --checkers 8 --tpslimit 8 --retries 5 "${limit[@]}"
	rc=$?

	# Proof, not a promise: every file in the bucket must now be in Drive at the
	# same size. rclone's "N differences found" counts files missing from Drive and
	# files whose size differs; no summary line at all is treated as unproven.
	missing="$(rclone_media check "spaces:$bucket" "${REMOTE}media" --one-way --size-only 2>&1 | sed -n 's/.* \([0-9][0-9]*\) differences found.*/\1/p' | tail -n1)"
	missing="${missing:-unknown}"
	printf '%s copy_exit=%s bucket_bytes=%s differences=%s drive_free=%s\n' \
		"$(date -Iseconds)" "$rc" "${bucket_bytes:-?}" "$missing" "${free_bytes:-?}" > "$MEDIA_STATUS_FILE"
	if [ "$rc" -ne 0 ] || [ "$missing" != "0" ]; then
		log "MEDIA INCOMPLETE: rclone exit $rc, $missing file(s) missing from Drive or different; next run carries on"
		return 1
	fi
	log "media copied: ${bucket_bytes:-?} bytes in the bucket, all in Drive; ${free_bytes:-?} bytes free there"
}

if [ "$BACKUP_PART" = "media" ]; then
	media_backup || true
	exit 0
fi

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

# The database is safe in Drive by now; a media problem must not turn this run red.
set +e
media_backup
set -e
