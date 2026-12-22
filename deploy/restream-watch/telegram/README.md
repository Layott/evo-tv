# Telegram watcher (built, put aside)

A small worker that reads public channels and groups and searches Telegram for our name, using a normal user account
(a bot cannot read channels it is not an admin of). It is off: nothing starts it and no server setting turns it on by
itself. It is Python with Telethon rather than Node because Telethon is the long standing client for this, makes the
session string in a few lines, and keeps the dependency out of the app and its lockfile.

## Switching it on (the owner, once)

1. Make a Telegram account on a number used for nothing else. Do not use a personal account.
2. Signed in as that account, open https://my.telegram.org, choose "API development tools", create an application,
   and note `api_id` and `api_hash`.
3. On your own computer, in this folder:

       python -m venv .venv
       .venv/bin/pip install -r requirements.txt     (Windows: .venv\Scripts\pip)
       .venv/bin/python login.py                     (Windows: .venv\Scripts\python)

   Type the two values, the phone number and the code Telegram sends. It prints `TELEGRAM_SESSION=...`.
4. Put `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` and `TELEGRAM_SESSION` in the server's `.env`. Never commit them.
5. `RESTREAM_SECRET` must be in the same `.env` (16 characters or more, the one the other workers use).
6. On the server, in `/srv/evotv`: `docker compose up -d --no-deps api-1 api-2` (recreates them so they read the new
   settings; a restart does not), then `docker compose --profile telegram-watch up -d --build telegram-watch`.
7. In the admin, Restream watch: add the channels to read and the words to search for.

The session line signs in as that account. If it leaks, end it in Telegram (Settings, Devices) and make a new one.

## What it does not do

It does not join, post, reply or download videos. It reads public posts from the last 24 hours and takes the small
preview picture of a video so the app can compare it. If Telegram asks it to wait, it waits.
