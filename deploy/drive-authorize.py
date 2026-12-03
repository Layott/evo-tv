"""Authorize rclone for Google Drive (scope drive.file) and write the droplet's
rclone.conf over SSH, printing no secret.

  python -I deploy/drive-authorize.py <desktop client_secret.json>

The client is the "EVO TV mailer" Desktop client in Google Cloud project
evo-tv-516315 (Google Auth Platform > Clients > Download JSON). Run it whenever
the nightly backup starts failing at upload with invalid_grant.

drive.file: rclone can see and change only the files it created itself, never
the rest of the EVO TV Drive.
"""
import base64
import json
import subprocess
import sys


def say(line):
    sys.stderr.write(line + "\n")
    sys.stderr.flush()


def main():
    client = json.load(open(sys.argv[1], encoding="utf-8"))["installed"]
    blob = json.dumps(
        {"client_id": client["client_id"], "client_secret": client["client_secret"], "scope": "drive.file"},
        separators=(",", ":"),
    )
    b64 = base64.b64encode(blob.encode()).decode().rstrip("=")

    say("Opening Google for Drive. Sign in as the EVO TV account and allow it.")
    run = subprocess.run(["rclone", "authorize", "drive", b64], stdout=subprocess.PIPE, text=True)
    if run.returncode != 0:
        sys.exit(f"rclone authorize failed (exit {run.returncode})")

    lines = run.stdout.splitlines()
    try:
        start = next(i for i, l in enumerate(lines) if "--->" in l)
        end = next(i for i, l in enumerate(lines) if "<---" in l)
    except StopIteration:
        sys.exit("rclone printed no token block")
    payload = "".join(l.strip() for l in lines[start + 1 : end])

    # Newer rclone wraps the token: base64 of {"token": "<json>"}. Older prints the JSON itself.
    if payload.startswith("{"):
        token = payload
    else:
        padded = payload + "=" * (-len(payload) % 4)
        try:
            wrapped = json.loads(base64.b64decode(padded))
        except Exception:
            wrapped = json.loads(base64.urlsafe_b64decode(padded))
        token = wrapped["token"]
    parsed = json.loads(token)
    if not parsed.get("refresh_token"):
        sys.exit("token has no refresh_token; nothing written")

    conf = "\n".join(
        [
            "[gdrive]",
            "type = drive",
            f"client_id = {client['client_id']}",
            f"client_secret = {client['client_secret']}",
            "scope = drive.file",
            f"token = {token}",
            "",
        ]
    )
    write = subprocess.run(
        [
            "ssh",
            "evotv",
            "umask 077; mkdir -p /root/.config/rclone && cat > /root/.config/rclone/rclone.conf.new"
            " && mv /root/.config/rclone/rclone.conf.new /root/.config/rclone/rclone.conf"
            " && chmod 600 /root/.config/rclone/rclone.conf && wc -c < /root/.config/rclone/rclone.conf",
        ],
        input=conf,
        text=True,
        capture_output=True,
    )
    if write.returncode != 0:
        sys.exit(f"writing rclone.conf on the droplet failed: {write.stderr.strip()}")
    say(f"rclone.conf written on the droplet ({write.stdout.strip()} bytes), refresh token length {len(parsed['refresh_token'])}")


if __name__ == "__main__":
    main()
