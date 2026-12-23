"""Materialize server-only configuration without printing secret values."""
import argparse
import functools
import hashlib
import hmac
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

GENERATED = re.compile(r'[A-Za-z0-9]{64}')
PARTICIPANT = r'(?:\d{8,15}|wa_[A-Za-z0-9_-]{8,64})'
# Values the owner pastes into the WhatsApp secret after deploy. Empty keeps WhatsApp off (the webhook answers 503).
# At most five participants, the limit of the Meta test number and of the approved trial (C-DP-7).
WHATSAPP_FIELDS = {
    'accessToken': ('WHATSAPP_ACCESS_TOKEN', re.compile(r'[A-Za-z0-9]{20,2048}')),
    'appSecret': ('WHATSAPP_APP_SECRET', re.compile(r'[a-f0-9]{32}')),
    'phoneNumberId': ('WHATSAPP_PHONE_NUMBER_ID', re.compile(r'\d{5,20}')),
    'graphVersion': ('WHATSAPP_GRAPH_VERSION', re.compile(r'v\d{1,3}\.\d')),
    'testRecipientAllowlist': ('WHATSAPP_TEST_RECIPIENT_ALLOWLIST', re.compile(PARTICIPANT + '(?:,' + PARTICIPANT + '){0,4}')),
}
TELEGRAM_PARTICIPANT = r'(?:[1-9]\d{0,15}|tg_[a-f0-9]{32})'
# Two optional fields the owner adds to the same secret, which the host may already read. Both are needed; until then
# Telegram is off (its webhook answers 503). At most ten people: the team and the approved trial (C-WA-10, C-DP-7).
TELEGRAM_FIELDS = {
    'telegramBotToken': ('TELEGRAM_BOT_TOKEN', re.compile(r'\d{6,12}:[A-Za-z0-9_-]{30,64}')),
    'telegramAllowlist': ('TELEGRAM_ALLOWLIST', re.compile(TELEGRAM_PARTICIPANT + '(?:,' + TELEGRAM_PARTICIPANT + '){0,9}')),
}


def generated(value):
    if not GENERATED.fullmatch(value):
        raise ValueError('Unexpected secret format')
    return value


def owner_fields(raw, fields):
    """Map owner-filled fields of the WhatsApp secret (JSON) to environment variables. Errors name the field, never the value."""
    values = json.loads(raw)
    if not isinstance(values, dict):
        raise ValueError('WhatsApp secret must be a JSON object')
    environment = {}
    for field, (name, pattern) in fields.items():
        value = values.get(field, '')
        if not isinstance(value, str):
            raise ValueError('Unexpected WhatsApp secret format: ' + field)
        value = value.strip().replace(' ', '').replace('+', '')
        if value and not pattern.fullmatch(value):
            raise ValueError('Unexpected WhatsApp secret format: ' + field)
        if value:
            environment[name] = value
    missing = [field for field, (name, _) in fields.items() if name not in environment]
    return environment, missing


def whatsapp_environment(raw):
    return owner_fields(raw, WHATSAPP_FIELDS)


def telegram_environment(raw, session_secret):
    """Telegram needs both fields. The webhook secret is derived, so there is nothing more to fill in or to rotate by hand."""
    environment, missing = owner_fields(raw, TELEGRAM_FIELDS)
    if missing:
        return {}, missing
    webhook_secret = hmac.new(session_secret.encode(), b'kfc-telegram-webhook-v1', hashlib.sha256).hexdigest()
    return {**environment, 'TELEGRAM_WEBHOOK_SECRET': webhook_secret}, []


def running_values(path, prefix):
    """The values one channel already runs with, so refreshing the other channel leaves them exactly as they are."""
    lines = path.read_text(encoding='utf-8').splitlines()
    return dict(line.split('=', 1) for line in lines if line.startswith(prefix) and '=' in line)


def build_environment(config, read_secret, whatsapp_running=None, telegram_running=None):
    """Runtime environment of the single Next.js process: tool agent, real KFC catalog, chat channels on the in-process queue."""
    channel_secret = read_secret(config['whatsappSecret'])
    session_secret = generated(read_secret(config['sessionSecret']))
    # A channel with running values is not being refreshed: its fields in the secret are not even read.
    whatsapp, missing = whatsapp_environment(channel_secret) if whatsapp_running is None else (whatsapp_running, [])
    telegram = telegram_environment(channel_secret, session_secret)[0] if telegram_running is None else telegram_running
    environment = {'AI_PROVIDER': 'bedrock', 'PERSISTENCE_DRIVER': 'local', 'LOCAL_DATA_DIR': '/data',
                   'AWS_REGION': config['region'], 'BEDROCK_MODEL_ID': config['model'],
                   'BEDROCK_DAILY_REQUEST_LIMIT': str(config['dailyLimit']),
                   'ADMIN_PASSWORD': generated(read_secret(config['adminSecret'])),
                   'SESSION_SECRET': session_secret,
                   'KFC_AGENT_MODE': 'tools', 'KFC_CATALOG': 'kfc', 'KFC_PURCHASE_ASSISTANT': '0',
                   'CHANNEL_QUEUE_DRIVER': 'local',
                   # C-DP-5: delete WhatsApp and Telegram conversations older than 90 days, inside this process (local JSON).
                   'CHANNEL_PURGE_AUTO': '1',
                   'CHANNEL_ID_SECRET': generated(read_secret(config['channelIdSecret'])),
                   'WHATSAPP_VERIFY_TOKEN': generated(read_secret(config['whatsappVerifySecret'])),
                   # Test mode: replies go only to the allowlist (C-WA-2). "live", templates or an open inbox need a new approval.
                   'WHATSAPP_ENV': 'test', 'WHATSAPP_ALLOW_TEMPLATES': '0', 'WHATSAPP_INBOUND_OPEN': '0',
                   # Only the people in telegramAllowlist (C-WA-10); opening the bot to everyone needs a new approval.
                   'TELEGRAM_INBOUND_OPEN': '0',
                   **whatsapp, **telegram}
    return environment, missing


def private_write(path, text):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            os.chmod(temporary, 0o600)
            file.write(text)
            file.flush()
            os.fsync(file.fileno())
            file.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def write_runtime(config, read_secret, directory, require_whatsapp=False, expected_daily_limit=None, require_telegram=False):
    if expected_daily_limit is not None and (
            type(config.get('dailyLimit')) is not int or str(config['dailyLimit']) != expected_daily_limit):
        raise ValueError('Host inference limit differs from the reviewed release target')
    current = directory / 'runtime.env'
    environment, missing = build_environment(
        config, read_secret,
        whatsapp_running=running_values(current, 'WHATSAPP_') if require_telegram else None,
        telegram_running=running_values(current, 'TELEGRAM_') if require_whatsapp else None)
    needed = missing if require_whatsapp else []
    if require_telegram:
        needed = telegram_environment(read_secret(config['whatsappSecret']), environment['SESSION_SECRET'])[1]
    if needed:
        raise ValueError('WhatsApp secret needs: ' + ', '.join(needed))
    private_write(directory / 'runtime.env', ''.join(f'{key}={value}\n' for key, value in environment.items()))
    return missing


def nginx_config(origin):
    # A Telegram message of 4,096 characters with a quoted one can pass 32 KB; a refused update would be sent again and
    # hold back the ones after it. The proxy settings stay at server level so both locations inherit all of them.
    return '''events { worker_connections 256; }
http {
  access_log off;
  server {
    listen 80;
    client_max_body_size 32k;
    if ($http_x_kfc_origin != "ORIGIN_TOKEN") { return 403; }
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-KFC-Origin "";
    proxy_read_timeout 30s;
    proxy_buffering off;
    location / {
      proxy_pass http://127.0.0.1:3000;
    }
    location = /api/channels/telegram/webhook {
      client_max_body_size 256k;
      proxy_pass http://127.0.0.1:3000;
    }
  }
}
'''.replace('ORIGIN_TOKEN', origin)


def main():
    parser = argparse.ArgumentParser()
    refresh = parser.add_mutually_exclusive_group()
    refresh.add_argument('--require-whatsapp', action='store_true')
    refresh.add_argument('--require-telegram', action='store_true')
    args = parser.parse_args()
    config = json.loads(Path('/etc/kfc/config.json').read_text())

    @functools.lru_cache(maxsize=None)
    def read_secret(arn):
        result = subprocess.run(['aws', 'secretsmanager', 'get-secret-value', '--secret-id', arn,
                                 '--region', config['region'], '--output', 'json', '--no-cli-pager'],
                                check=True, capture_output=True, text=True)
        return json.loads(result.stdout)['SecretString']

    directory = Path('/etc/kfc')
    origin = None if args.require_whatsapp or args.require_telegram else generated(read_secret(config['originSecret']))
    missing = write_runtime(config, read_secret, directory, args.require_whatsapp,
                            expected_daily_limit=os.environ.get('KFC_RELEASE_DAILY_LIMIT'),
                            require_telegram=args.require_telegram)
    if args.require_telegram:
        print('WhatsApp: unchanged')
    else:
        print('WhatsApp: configured' if not missing else 'WhatsApp: off until the WhatsApp secret has ' + ', '.join(missing))
    if args.require_whatsapp:
        print('Telegram: unchanged')
    else:
        _, missing = telegram_environment(read_secret(config['whatsappSecret']), read_secret(config['sessionSecret']))
        print('Telegram: configured' if not missing else 'Telegram: off until the WhatsApp secret has ' + ', '.join(missing))
    if origin is None:
        return
    # release.sh proves this file with nginx, then puts it in place together with the new proxy.
    private_write(directory / 'nginx.conf.next', nginx_config(origin))


if __name__ == '__main__':
    main()
