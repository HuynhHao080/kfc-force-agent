"""Materialize server-only configuration without printing secret values."""
import argparse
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


def generated(value):
    if not GENERATED.fullmatch(value):
        raise ValueError('Unexpected secret format')
    return value


def whatsapp_environment(raw):
    """Map the owner-filled WhatsApp secret (JSON) to environment variables. Errors name the field, never the value."""
    values = json.loads(raw)
    if not isinstance(values, dict):
        raise ValueError('WhatsApp secret must be a JSON object')
    environment = {}
    for field, (name, pattern) in WHATSAPP_FIELDS.items():
        value = values.get(field, '')
        if not isinstance(value, str):
            raise ValueError('Unexpected WhatsApp secret format: ' + field)
        value = value.strip().replace(' ', '').replace('+', '')
        if value and not pattern.fullmatch(value):
            raise ValueError('Unexpected WhatsApp secret format: ' + field)
        if value:
            environment[name] = value
    missing = [field for field, (name, _) in WHATSAPP_FIELDS.items() if name not in environment]
    return environment, missing


def build_environment(config, read_secret):
    """Runtime environment of the single Next.js process: tool agent, real KFC catalog, WhatsApp on the in-process queue."""
    whatsapp, missing = whatsapp_environment(read_secret(config['whatsappSecret']))
    environment = {'AI_PROVIDER': 'bedrock', 'PERSISTENCE_DRIVER': 'local', 'LOCAL_DATA_DIR': '/data',
                   'AWS_REGION': config['region'], 'BEDROCK_MODEL_ID': config['model'],
                   'BEDROCK_DAILY_REQUEST_LIMIT': str(config['dailyLimit']),
                   'ADMIN_PASSWORD': generated(read_secret(config['adminSecret'])),
                   'SESSION_SECRET': generated(read_secret(config['sessionSecret'])),
                   'KFC_AGENT_MODE': 'tools', 'KFC_CATALOG': 'kfc', 'KFC_PURCHASE_ASSISTANT': '0',
                   'CHANNEL_QUEUE_DRIVER': 'local',
                   # C-DP-5: delete WhatsApp conversations older than 90 days, inside this process (local JSON).
                   'CHANNEL_PURGE_AUTO': '1',
                   'CHANNEL_ID_SECRET': generated(read_secret(config['channelIdSecret'])),
                   'WHATSAPP_VERIFY_TOKEN': generated(read_secret(config['whatsappVerifySecret'])),
                   # Test mode: replies go only to the allowlist (C-WA-2). "live", templates or an open inbox need a new approval.
                   'WHATSAPP_ENV': 'test', 'WHATSAPP_ALLOW_TEMPLATES': '0', 'WHATSAPP_INBOUND_OPEN': '0',
                   **whatsapp}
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


def write_runtime(config, read_secret, directory, require_whatsapp=False, expected_daily_limit=None):
    if expected_daily_limit is not None and (
            type(config.get('dailyLimit')) is not int or str(config['dailyLimit']) != expected_daily_limit):
        raise ValueError('Host inference limit differs from the reviewed release target')
    environment, missing = build_environment(config, read_secret)
    if missing and require_whatsapp:
        raise ValueError('WhatsApp secret needs: ' + ', '.join(missing))
    private_write(directory / 'runtime.env', ''.join(f'{key}={value}\n' for key, value in environment.items()))
    return missing


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--require-whatsapp', action='store_true')
    args = parser.parse_args()
    config = json.loads(Path('/etc/kfc/config.json').read_text())

    def read_secret(arn):
        result = subprocess.run(['aws', 'secretsmanager', 'get-secret-value', '--secret-id', arn,
                                 '--region', config['region'], '--output', 'json', '--no-cli-pager'],
                                check=True, capture_output=True, text=True)
        return json.loads(result.stdout)['SecretString']

    directory = Path('/etc/kfc')
    origin = None if args.require_whatsapp else generated(read_secret(config['originSecret']))
    missing = write_runtime(config, read_secret, directory, args.require_whatsapp,
                            expected_daily_limit=os.environ.get('KFC_RELEASE_DAILY_LIMIT'))
    print('WhatsApp: configured' if not missing else 'WhatsApp: off until the WhatsApp secret has ' + ', '.join(missing))
    if origin is None:
        return
    nginx = '''events { worker_connections 256; }
http {
  access_log off;
  server {
    listen 80;
    client_max_body_size 32k;
    if ($http_x_kfc_origin != "ORIGIN_TOKEN") { return 403; }
    location / {
      proxy_pass http://127.0.0.1:3000;
      proxy_set_header Host $http_host;
      proxy_set_header X-Forwarded-Host $http_host;
      proxy_set_header X-Forwarded-Proto https;
      proxy_set_header X-KFC-Origin "";
      proxy_read_timeout 30s;
      proxy_buffering off;
    }
  }
}
'''
    private_write(directory / 'nginx.conf', nginx.replace('ORIGIN_TOKEN', origin))


if __name__ == '__main__':
    main()
