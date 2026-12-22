"""Run once, by the owner, to make TELEGRAM_SESSION. Asks for the phone number and the code Telegram sends.

The printed line signs in as that account: treat it like a password.
"""

import os

from telethon.sessions import StringSession
from telethon.sync import TelegramClient

api_id = int(os.environ.get("TELEGRAM_API_ID") or input("api_id: "))
api_hash = os.environ.get("TELEGRAM_API_HASH") or input("api_hash: ")

with TelegramClient(StringSession(), api_id, api_hash) as client:
    print("\nTELEGRAM_SESSION=" + client.session.save())
