"""Reads public Telegram channels and searches for our name, and hands what it finds to the app.

Put aside by default: nothing runs unless the compose profile "telegram-watch" is started with the three TELEGRAM
settings. It only reads. It never joins, posts or downloads a video (only the small preview picture of one).

Env: API_URL, RESTREAM_SECRET, TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION, EVERY_SECONDS (default 600).
"""

import asyncio
import base64
import datetime
import json
import os
import sys
import urllib.request

from telethon import TelegramClient
from telethon.errors import FloodWaitError
from telethon.sessions import StringSession
from telethon.tl.types import Channel

PATH = "/api/internal/restream-watch/telegram"
# Only recent posts: an old one is not a live restream.
MAX_AGE = datetime.timedelta(hours=24)


def need(name):
    value = os.environ.get(name, "")
    if not value:
        sys.exit(f"{name} is required")
    return value


def call(method, body=None):
    request = urllib.request.Request(
        need("API_URL") + PATH,
        data=None if body is None else json.dumps(body).encode(),
        headers={"authorization": f"Bearer {need('RESTREAM_SECRET')}", "content-type": "application/json"},
        method=method,
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def needle_in(text, needles):
    low = text.lower()
    return next((n for n in needles if n.lower() in low), None)


async def hit_from(client, message, needles, fallback=None):
    """A post as the app wants it, or None when it is old, private or does not mention us."""
    chat = await message.get_chat()
    # Channels and groups only: a global search also returns the account's own private chats.
    username = chat.username if isinstance(chat, Channel) else None
    if not username or datetime.datetime.now(datetime.timezone.utc) - message.date > MAX_AGE:
        return None
    text = message.raw_text or ""
    needle = needle_in(text, needles) or fallback
    if not needle:
        return None
    hit = {"chat": username, "messageId": message.id, "text": text[:1000], "needle": needle[:100]}
    if message.video:
        picture = await client.download_media(message, file=bytes, thumb=-1)
        if picture and len(picture) < 700_000:
            hit["image"] = base64.b64encode(picture).decode()
    return hit


async def scan(client, plan):
    needles = plan["needles"]
    hits = {}

    async def keep(message, fallback=None):
        hit = await hit_from(client, message, needles, fallback)
        if hit:
            hits[(hit["chat"], hit["messageId"])] = hit

    for channel in plan["channels"]:
        try:
            async for message in client.iter_messages(channel.lstrip("@"), limit=50):
                await keep(message)
        except FloodWaitError:
            raise
        except Exception as error:  # one missing or private channel must not stop the rest
            print(f"channel {channel}: {type(error).__name__}", flush=True)
    for term in plan["searches"][:20]:
        # A global search: everything public that Telegram returns for the word.
        async for message in client.iter_messages(None, search=term, limit=20):
            await keep(message, fallback=term)
        await asyncio.sleep(2)
    return list(hits.values())


async def main():
    every = int(os.environ.get("EVERY_SECONDS", "600"))
    client = TelegramClient(StringSession(need("TELEGRAM_SESSION")), int(need("TELEGRAM_API_ID")), need("TELEGRAM_API_HASH"))
    await client.connect()
    if not await client.is_user_authorized():
        sys.exit("The Telegram session is not signed in. Make a new one: see README.md.")
    while True:
        try:
            hits = await scan(client, call("GET"))
            for start in range(0, len(hits), 50):
                call("POST", {"hits": hits[start : start + 50]})
            print(f"sent {len(hits)}", flush=True)
        except FloodWaitError as wait:
            print(f"Telegram asked us to wait {wait.seconds} seconds", flush=True)
            await asyncio.sleep(wait.seconds)
        except Exception as error:
            print(f"scan failed: {type(error).__name__}: {error}", flush=True)
        await asyncio.sleep(every)


if __name__ == "__main__":
    asyncio.run(main())
