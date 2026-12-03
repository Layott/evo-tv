# Backups (owner rule R82)

Schedule, retention, where the copies go, where the key is, and the last time a restore was
rehearsed. Re-rehearse at least every 90 days and update the date below.

## What is backed up

| Thing | How | Schedule | Retention | Destination |
|---|---|---|---|---|
| Production database (DO Managed Postgres 17, `evotv-db`) | `pg_dump -Fc`, checked with `pg_restore --list`, age-encrypted | nightly 01:30 Africa/Lagos (`30 1 * * *`, root crontab on `evotv-prod`) | 30 days in Drive, deleted outright; 7 days of encrypted copies on the droplet | Google Drive of the EVO TV Google account, `EVO TV backups/database/` |
| Server `.env` (`/srv/evotv/.env`, every secret) | age-encrypted | same run | same | `EVO TV backups/env/` |
| Media bucket (Spaces `evotv-media`) | not backed up yet | | | see "Not covered" |

Which account: the company's main Google account (moved there on 3 December 2026; the owner knows
which). To move it again, re-run `deploy/drive-authorize.py` signed in as the new account.

Script: `deploy/backup.sh` (on the droplet at `/srv/evotv/backup.sh`). Log: `journalctl -t evotv-backup`.
Last good run: `/var/backups/evotv/last-success`.

DigitalOcean's own weekly droplet backups (4.80 USD a month) also run, but they live in the same
account as everything else, which is exactly the copy that was lost in September 2026. They are
not the backup; Drive is.

## Key

Retention aside, the one thing that decides whether a backup is any use is the key.

- Encryption: age, X25519. Public key (recipient) on the droplet at `/srv/evotv/backup-recipient.txt`:
  `age1cg5cx9ucslm8a8u6yquxsppw8l60mqn90a9nxenhkqt5qumphc7su4wyzz`
- Secret key: **only** off the droplet, on the owner's laptop beside the other EVO TV backups
  (`LAYO/BACKUPS/evotv/keys/`, readable by the owner's Windows account only), with a second copy
  in the owner's password manager. Lose both and every backup is unreadable.
- Why encrypted: the dump holds every user's email, password hash and Google sign-in token, and
  `.env` holds every production secret. A Drive shared by mistake, or a phished Google password,
  must not hand those over.

## Drive access

- rclone remote `gdrive`, config `/root/.config/rclone/rclone.conf` (600), scope `drive.file`:
  rclone sees only files it created itself, nothing else in the Drive.
- OAuth client: "EVO TV mailer" (Desktop), Google Cloud project `evo-tv-516315`. Token minted on
  the laptop by `deploy/drive-authorize.py`, written to the droplet over SSH, never printed.

## Proof

| Date | What was proved | Result |
|---|---|---|
| 3 December 2026 | Dry run on the droplet: dump, `pg_restore --list`, encrypt | 221,537 bytes, 527 entries, age header present |
| 3 December 2026 | First run with the Drive API still disabled | failed at upload (`accessNotConfigured`), exit 1, "nothing pruned" |
| 3 December 2026 | First real run | `database/evotv-db-2026-12-03T1734.dump.age` 221,785 bytes and `env/evotv-env-2026-12-03T1734.age` 13,381 bytes in Drive, MD5 matched, exit 0 |
| 3 December 2026 | A failed dump deletes nothing | file back-dated to 1 October 2026 planted in `database/`, run with an unreachable `BACKUP_DB_URL`: "Connection refused", exit 1, both files still listed |
| 3 December 2026 | Retention prunes only what is over 30 days | next normal run: back-dated file gone, not in Drive's trash, both real copies kept |
| 3 December 2026 | The secret key is not on the droplet | `grep -rlI AGE-SECRET-KEY /srv/evotv /root /etc`: 0 files |
| 3 December 2026 | Drive account and space | first the EVO TV mail account (5.0 GiB limit) |
| 3 December 2026 | Moved, at the owner's choice, to the company's main Google account | re-consented with `deploy/drive-authorize.py`; Drive API reports a 5,120 GiB limit; run 17:48 exit 0; that copy pulled back, decrypted and restored: counts equal to production |

## Restore rehearsal

Last rehearsed: **3 December 2026**. Due again by: **3 March 2027**.

Result on 3 December 2026: `evotv-db-2026-12-03T1735.dump.age` pulled from Drive, decrypted on the
laptop, restored with `pg_restore` exit 0. Counts identical to production at the same moment: tables
78, migrations 54, users 7, accounts 8, sessions 29, shows 5, channels 5, epg_slots 0, audit_log 16.
The `.env` copy from Drive decrypted to the same sha256 as the live file (`2a53ee89...`). Plaintext
and the throwaway container were removed afterwards.

Steps rehearsed (also `docs/RUNBOOK-new-do-account-2026-11-30.md`, Part 7, "Restore"):
the newest Drive copy pulled, decrypted with the laptop key, restored into a throwaway
`postgres:17-alpine` with `pg_restore --no-owner --no-privileges --exit-on-error`, row counts
compared with production.

## Not covered

- **Media bucket.** `evotv-media` held 0 objects on 3 December 2026, so there was nothing to copy.
  Once shows and VODs go back in, it needs its own copy: Drive's free 15 GB is shared with Gmail
  and video will outgrow it. Decision for the owner: a paid Drive tier, or a second bucket in
  another provider.
- **Failure alerts.** A failed run is logged and prunes nothing, but nobody is told. A check that
  lives outside the droplet (for example a daily Apps Script in the EVO TV account that emails if
  the newest file in `database/` is older than 26 hours) would also catch the droplet going dark,
  which is what went unnoticed from September to November 2026.
