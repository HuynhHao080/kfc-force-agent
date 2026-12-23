"""Tell Telegram where to deliver updates. Runs on the host after the app is healthy.

The Bot API address contains the bot token, so nothing here prints an address, an exception message or a chat id:
only an HTTP status, an error type, and what getWebhookInfo says about delivery.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

API = 'https://api.telegram.org/bot'
WEBHOOK_PATH = '/api/channels/telegram/webhook'
PUBLIC_URL = re.compile(r'https://[a-z0-9]+\.cloudfront\.net')
# Same list as BOT_COMMANDS in src/lib/channels/telegram/poller.ts (scripts/test-aws-package.py compares them).
COMMANDS = [
    {'command': 'start', 'description': 'Bắt đầu đặt món'},
    {'command': 'menu', 'description': 'Xem thực đơn'},
    {'command': 'giohang', 'description': 'Xem giỏ hàng'},
    {'command': 'donhang', 'description': 'Xem đơn và đặt lại'},
    {'command': 'trogiup', 'description': 'Cách dùng'},
]


class BotApiError(Exception):
    """Carries only text that is safe to print."""


def call(token, method, payload):
    request = urllib.request.Request(API + token + '/' + method, data=json.dumps(payload).encode(),
                                     headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        raise BotApiError('HTTP ' + str(error.code)) from None
    except Exception as error:
        raise BotApiError(type(error).__name__) from None
    if not isinstance(body, dict) or body.get('ok') is not True:
        raise BotApiError('Bot API refused the request')
    return body.get('result')


def read_environment(path):
    return dict(line.split('=', 1) for line in path.read_text(encoding='utf-8').splitlines() if '=' in line)


def main(path=Path('/etc/kfc/runtime.env'), public_url=None):
    environment = read_environment(path)
    token, secret = environment.get('TELEGRAM_BOT_TOKEN'), environment.get('TELEGRAM_WEBHOOK_SECRET')
    if not token or not secret:
        print('Telegram: off')
        return 0
    if not PUBLIC_URL.fullmatch(public_url or ''):
        print('Telegram: the public address is missing or not the reviewed CloudFront address')
        return 1
    address = public_url + WEBHOOK_PATH
    try:
        # One connection keeps a customer's messages in order; the webhook answers as soon as an update is queued.
        call(token, 'setWebhook', {'url': address, 'secret_token': secret,
                                   'allowed_updates': ['message', 'callback_query'], 'max_connections': 1})
        try:
            call(token, 'setMyCommands', {'commands': COMMANDS})
        except BotApiError as error:
            print('Telegram: command list not updated (' + str(error) + ')')
        info = call(token, 'getWebhookInfo', {})
    except BotApiError as error:
        print('Telegram: ' + str(error))
        return 1
    if not isinstance(info, dict) or info.get('url') != address:
        print('Telegram: the bot reports a different webhook')
        return 1
    print('Telegram: webhook set, ' + str(info.get('pending_update_count', 0)) + ' update(s) waiting')
    if info.get('last_error_message'):
        # Telegram keeps the newest delivery error, which can be older than this release.
        print('Telegram: last delivery error: ' + str(info['last_error_message'])[:120])
    return 0


if __name__ == '__main__':
    sys.exit(main(public_url=os.environ.get('KFC_PUBLIC_URL')))
