"""Offline AWS source-package and infrastructure safety regressions."""
import contextlib
import hashlib
import importlib.util
import io
import json
import re
import runpy
import subprocess
import sys
import tarfile
import tempfile
import unittest
import urllib.error
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('aws_release', ROOT / 'scripts/build-aws-release.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
runtime_spec = importlib.util.spec_from_file_location('aws_runtime_config', ROOT / 'infra/aws/runtime-config.py')
runtime = importlib.util.module_from_spec(runtime_spec)
runtime_spec.loader.exec_module(runtime)
webhook_spec = importlib.util.spec_from_file_location('aws_telegram_webhook', ROOT / 'infra/aws/telegram-webhook.py')
webhook = importlib.util.module_from_spec(webhook_spec)
webhook_spec.loader.exec_module(webhook)

GENERATED = {'admin': 'A' * 64, 'session': 'S' * 64, 'channel': 'C' * 64, 'verify': 'V' * 64}
RUNTIME_CONFIG = {'region': 'ap-southeast-1', 'model': 'global.anthropic.claude-haiku-4-5-20251001-v1:0', 'dailyLimit': 200,
                  'adminSecret': 'admin', 'sessionSecret': 'session', 'channelIdSecret': 'channel',
                  'whatsappVerifySecret': 'verify', 'whatsappSecret': 'whatsapp'}
# Synthetic values in the shape Meta uses; the numbers are in the fake +84900000xxx range (C-DP-8).
FILLED = {'accessToken': 'EAA' + 'x1' * 40, 'appSecret': 'ab' * 16, 'phoneNumberId': '1234567890',
          'graphVersion': 'v25.0', 'testRecipientAllowlist': '84900000001, +84900000002', 'unused': 'random'}
# Synthetic Telegram values: the shape @BotFather and private chats use, not a real bot or person.
TELEGRAM = {'telegramBotToken': '1234567890:' + 'Ab-_9' * 7, 'telegramAllowlist': '700000001, 700000002'}

def environment_for(whatsapp):
    secrets = {**GENERATED, 'whatsapp': json.dumps(whatsapp)}
    return runtime.build_environment(RUNTIME_CONFIG, lambda arn: secrets[arn])

class RuntimeConfigTests(unittest.TestCase):
    def test_tool_agent_catalog_and_whatsapp_on_the_local_queue(self):
        environment, missing = environment_for(FILLED)
        self.assertEqual(missing, [])
        self.assertEqual(environment['KFC_AGENT_MODE'], 'tools')
        self.assertEqual(environment['KFC_CATALOG'], 'kfc')
        self.assertEqual(environment['KFC_PURCHASE_ASSISTANT'], '0')
        self.assertEqual(environment['CHANNEL_QUEUE_DRIVER'], 'local')
        # C-DP-5: the 90-day purge runs inside the one process that holds the local JSON data.
        self.assertEqual(environment['CHANNEL_PURGE_AUTO'], '1')
        self.assertEqual(environment['BEDROCK_MODEL_ID'], 'global.anthropic.claude-haiku-4-5-20251001-v1:0')
        self.assertEqual(environment['BEDROCK_DAILY_REQUEST_LIMIT'], '200')
        self.assertEqual(environment['CHANNEL_ID_SECRET'], 'C' * 64)
        self.assertEqual(environment['WHATSAPP_VERIFY_TOKEN'], 'V' * 64)
        self.assertEqual(environment['WHATSAPP_ACCESS_TOKEN'], FILLED['accessToken'])
        self.assertEqual(environment['WHATSAPP_TEST_RECIPIENT_ALLOWLIST'], '84900000001,84900000002')
        # Only the approved test mode: replies to the allowlist only, no templates, no open inbox.
        self.assertEqual((environment['WHATSAPP_ENV'], environment['WHATSAPP_ALLOW_TEMPLATES'], environment['WHATSAPP_INBOUND_OPEN']), ('test', '0', '0'))
        self.assertNotIn('unused', ''.join(environment))
        self.assertTrue(all('\n' not in value and '=' not in key for key, value in environment.items()))

    def test_empty_whatsapp_secret_keeps_the_web_app_and_turns_whatsapp_off(self):
        empty = {field: '' for field in runtime.WHATSAPP_FIELDS}
        environment, missing = environment_for({**empty, 'unused': 'random'})
        self.assertEqual(missing, list(runtime.WHATSAPP_FIELDS))
        self.assertFalse(any(key in environment for key in ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_PHONE_NUMBER_ID']))
        self.assertEqual(environment['ADMIN_PASSWORD'], 'A' * 64)

    def test_malformed_values_name_the_field_but_never_the_value(self):
        cases = {'accessToken': 'EAA token with spaces!', 'appSecret': 'not-hex', 'phoneNumberId': '+1 555',
                 'graphVersion': '25', 'testRecipientAllowlist': ','.join('8490000000' + str(n) for n in range(6))}
        for field, bad in cases.items():
            with self.subTest(field=field), self.assertRaises(ValueError) as caught:
                environment_for({**FILLED, field: bad})
            self.assertIn(field, str(caught.exception))
            self.assertNotIn(bad, str(caught.exception))
        with self.assertRaises(ValueError):
            runtime.build_environment(RUNTIME_CONFIG, lambda arn: {**GENERATED, 'channel': 'short', 'whatsapp': json.dumps(FILLED)}[arn])

    def test_whatsapp_refresh_writes_only_validated_runtime_values(self):
        with tempfile.TemporaryDirectory(prefix='kfc-runtime-refresh-') as tmp:
            directory = Path(tmp)
            environ = directory / 'runtime.env'
            nginx = directory / 'nginx.conf'
            environ.write_text('EXISTING=keep\n')
            nginx.write_text('existing proxy config\n')
            incomplete = {**GENERATED, 'whatsapp': json.dumps({**FILLED, 'testRecipientAllowlist': ''})}
            with self.assertRaisesRegex(ValueError, 'inference limit differs'):
                runtime.write_runtime(RUNTIME_CONFIG, {}.__getitem__, directory, require_whatsapp=True, expected_daily_limit='25')
            self.assertEqual(environ.read_text(), 'EXISTING=keep\n')
            with self.assertRaisesRegex(ValueError, 'testRecipientAllowlist'):
                runtime.write_runtime(RUNTIME_CONFIG, incomplete.__getitem__, directory, require_whatsapp=True)
            self.assertEqual(environ.read_text(), 'EXISTING=keep\n')
            complete = {**GENERATED, 'whatsapp': json.dumps(FILLED)}
            self.assertEqual(runtime.write_runtime(RUNTIME_CONFIG, complete.__getitem__, directory, require_whatsapp=True,
                                                   expected_daily_limit='200'), [])
            self.assertIn('BEDROCK_DAILY_REQUEST_LIMIT=200\n', environ.read_text())
            self.assertIn('WHATSAPP_INBOUND_OPEN=0\n', environ.read_text())
            self.assertEqual(nginx.read_text(), 'existing proxy config\n')
            self.assertEqual({entry.name for entry in directory.iterdir()}, {'nginx.conf', 'runtime.env'})


    def test_telegram_fields_sit_beside_the_whatsapp_values(self):
        environment, missing = environment_for({**FILLED, **TELEGRAM})
        self.assertEqual(missing, [])
        self.assertEqual(environment['TELEGRAM_BOT_TOKEN'], TELEGRAM['telegramBotToken'])
        self.assertEqual(environment['TELEGRAM_ALLOWLIST'], '700000001,700000002')
        # C-WA-10: only the listed people; opening the bot to everyone needs a new approval.
        self.assertEqual(environment['TELEGRAM_INBOUND_OPEN'], '0')
        self.assertEqual(environment['WHATSAPP_ACCESS_TOKEN'], FILLED['accessToken'])
        secret = environment['TELEGRAM_WEBHOOK_SECRET']
        self.assertRegex(secret, r'\A[A-Za-z0-9_-]{1,256}\Z')
        self.assertEqual(secret, environment_for({**FILLED, **TELEGRAM})[0]['TELEGRAM_WEBHOOK_SECRET'])
        self.assertNotIn(secret, [*GENERATED.values(), hashlib.sha256(GENERATED['session'].encode()).hexdigest()])
        self.assertTrue(all('\n' not in value for value in environment.values()))

    def test_telegram_stays_off_until_both_fields_are_filled(self):
        for telegram, expected in [({}, ['telegramBotToken', 'telegramAllowlist']),
                                   ({**TELEGRAM, 'telegramBotToken': ' '}, ['telegramBotToken']),
                                   ({**TELEGRAM, 'telegramAllowlist': ''}, ['telegramAllowlist'])]:
            with self.subTest(expected=expected):
                environment, missing = environment_for({**FILLED, **telegram})
                self.assertEqual(missing, [], 'WhatsApp does not depend on Telegram')
                self.assertFalse(any(key in environment for key in ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_ALLOWLIST']))
                self.assertEqual(runtime.telegram_environment(json.dumps({**FILLED, **telegram}), 'S' * 64)[1], expected)
        # The other way round: Telegram runs while WhatsApp is still empty.
        environment, missing = environment_for(TELEGRAM)
        self.assertEqual(missing, list(runtime.WHATSAPP_FIELDS))
        self.assertIn('TELEGRAM_BOT_TOKEN', environment)

    def test_malformed_telegram_values_name_the_field_but_never_the_value(self):
        cases = {'telegramBotToken': ['not-a-token', '1234567890:short', '1234567890:' + 'a' * 34 + '\nX=1'],
                 'telegramAllowlist': ['-1001234567890', '@someone', '0700000001', ','.join(str(700000001 + n) for n in range(11))]}
        for field, values in cases.items():
            for bad in values:
                with self.subTest(field=field, bad=bad), self.assertRaises(ValueError) as caught:
                    environment_for({**FILLED, **TELEGRAM, field: bad})
                self.assertIn(field, str(caught.exception))
                self.assertNotIn(bad, str(caught.exception))
        self.assertIn('tg_' + 'a' * 32, environment_for({**TELEGRAM, 'telegramAllowlist': 'tg_' + 'a' * 32})[0]['TELEGRAM_ALLOWLIST'])

    def test_refreshing_one_channel_keeps_the_running_values_of_the_other(self):
        def read(fields):
            return {**GENERATED, 'whatsapp': json.dumps(fields)}.__getitem__
        def lines(path):
            return dict(line.split('=', 1) for line in path.read_text().splitlines())
        changed = {**FILLED, 'accessToken': 'EAA' + 'y2' * 40, **TELEGRAM, 'telegramBotToken': '9876543210:' + 'Zz-_1' * 7}
        with tempfile.TemporaryDirectory(prefix='kfc-runtime-channel-') as tmp:
            directory, environ = Path(tmp), Path(tmp) / 'runtime.env'
            runtime.write_runtime(RUNTIME_CONFIG, read({**FILLED, **TELEGRAM}), directory)
            before = lines(environ)
            telegram = {key for key in before if key.startswith('TELEGRAM_')}
            self.assertEqual(len(telegram), 4)

            runtime.write_runtime(RUNTIME_CONFIG, read(changed), directory, require_whatsapp=True)
            after = lines(environ)
            self.assertEqual({key for key in after if after[key] != before.get(key)}, {'WHATSAPP_ACCESS_TOKEN'})
            # A half-filled Telegram field does not stop a WhatsApp refresh, and the running bot keeps its values.
            runtime.write_runtime(RUNTIME_CONFIG, read({**changed, 'telegramBotToken': 'half'}), directory, require_whatsapp=True)
            self.assertEqual(lines(environ), after)

            runtime.write_runtime(RUNTIME_CONFIG, read({**changed, 'accessToken': 'not valid!'}), directory, require_telegram=True)
            final = lines(environ)
            self.assertEqual({key for key in final if final[key] != after.get(key)}, {'TELEGRAM_BOT_TOKEN'})
            with self.assertRaisesRegex(ValueError, 'telegramAllowlist'):
                runtime.write_runtime(RUNTIME_CONFIG, read({**changed, 'telegramAllowlist': ''}), directory, require_telegram=True)
            self.assertEqual(lines(environ), final)

            # The release running today has no Telegram values: a WhatsApp refresh does not add them.
            environ.write_text('AI_PROVIDER=bedrock\n')
            runtime.write_runtime(RUNTIME_CONFIG, read(changed), directory, require_whatsapp=True)
            self.assertEqual({key for key in lines(environ) if key.startswith('TELEGRAM_')}, {'TELEGRAM_INBOUND_OPEN'})

    def test_only_the_telegram_webhook_accepts_a_larger_body(self):
        config = runtime.nginx_config('O' * 64)
        self.assertIn('if ($http_x_kfc_origin != "' + 'O' * 64 + '") { return 403; }', config)
        self.assertNotIn('ORIGIN_TOKEN', config)
        self.assertEqual(config.count('client_max_body_size 32k;'), 1)
        self.assertEqual(config.count('client_max_body_size 256k;'), 1)
        block = re.search(r'location = /api/channels/telegram/webhook \{([^}]*)\}', config).group(1)
        self.assertIn('client_max_body_size 256k;', block)
        self.assertIn('proxy_pass http://127.0.0.1:3000;', block)
        # Set once for the server: a location that defines its own proxy_set_header would drop the others.
        for line in ['proxy_set_header Host $http_host;', 'proxy_set_header X-Forwarded-Host $http_host;', 'proxy_set_header X-Forwarded-Proto https;',
                     'proxy_set_header X-KFC-Origin "";', 'proxy_read_timeout 30s;', 'proxy_buffering off;']:
            self.assertEqual(config.count(line), 1)
            self.assertNotIn(line, ''.join(re.findall(r'location [^{]*\{([^}]*)\}', config)))
        self.assertEqual(config.count('{'), config.count('}'))


class FakeResponse(io.BytesIO):
    def __init__(self, body):
        super().__init__(json.dumps(body).encode())


class TelegramWebhookTests(unittest.TestCase):
    URL = 'https://dfixture.cloudfront.net'
    SECRET = 'f' * 64

    def run_script(self, replies=None, environment=None, url=URL):
        """Run main() against a fake Bot API. A reply is a result, or an exception to raise."""
        token = TELEGRAM['telegramBotToken']
        environment = environment if environment is not None else {
            'TELEGRAM_BOT_TOKEN': token, 'TELEGRAM_WEBHOOK_SECRET': self.SECRET, 'TELEGRAM_ALLOWLIST': '700000001'}
        replies = {'setWebhook': True, 'setMyCommands': True,
                   'getWebhookInfo': {'url': self.URL + '/api/channels/telegram/webhook', 'pending_update_count': 0}, **(replies or {})}
        calls = []

        def urlopen(request, timeout):
            self.assertLessEqual(timeout, 30)
            base, method = request.full_url.rsplit('/', 1)
            self.assertEqual(base, 'https://api.telegram.org/bot' + token)
            calls.append((method, json.loads(request.data)))
            if isinstance(replies[method], Exception):
                raise replies[method]
            return FakeResponse({'ok': True, 'result': replies[method]})

        output = io.StringIO()
        with tempfile.TemporaryDirectory(prefix='kfc-telegram-webhook-') as tmp:
            path = Path(tmp) / 'runtime.env'
            path.write_text('AI_PROVIDER=bedrock\n' + ''.join(f'{key}={value}\n' for key, value in environment.items()))
            with patch.object(webhook.urllib.request, 'urlopen', urlopen), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
                code = webhook.main(path, url)
        for private in [token, token.split(':')[1], self.SECRET, '700000001', 'api.telegram.org']:
            self.assertNotIn(private, output.getvalue())
        return code, calls, output.getvalue()

    def test_registers_the_webhook_then_commands_then_reports(self):
        code, calls, output = self.run_script()
        self.assertEqual(code, 0)
        self.assertEqual(calls[0], ('setWebhook', {
            'url': self.URL + '/api/channels/telegram/webhook', 'secret_token': self.SECRET,
            'allowed_updates': ['message', 'callback_query'], 'max_connections': 1}))
        self.assertEqual(calls[1], ('setMyCommands', {'commands': webhook.COMMANDS}))
        self.assertEqual(calls[2], ('getWebhookInfo', {}))
        self.assertIn('Telegram: webhook set, 0 update(s) waiting', output)

    def test_command_list_equals_the_poller(self):
        poller = (ROOT / 'src/lib/channels/telegram/poller.ts').read_text(encoding='utf-8')
        block = poller[poller.index('export const BOT_COMMANDS'):]
        found = re.findall(r'\{ command: "([^"]+)", description: "([^"]+)" \}', block[:block.index('];')])
        self.assertGreaterEqual(len(found), 5)
        self.assertEqual([(entry['command'], entry['description']) for entry in webhook.COMMANDS], found)

    def test_reports_the_last_delivery_error(self):
        _, _, output = self.run_script({'getWebhookInfo': {'url': self.URL + '/api/channels/telegram/webhook', 'pending_update_count': 3,
                                                           'last_error_date': 1, 'last_error_message': 'Wrong response from the webhook: 503 Service Unavailable'}})
        self.assertIn('3 update(s) waiting', output)
        self.assertIn('Wrong response from the webhook: 503', output)

    def test_no_token_means_off_without_any_call(self):
        code, calls, output = self.run_script(environment={'TELEGRAM_INBOUND_OPEN': '0'})
        self.assertEqual((code, calls), (0, []))
        self.assertIn('Telegram: off', output)

    def test_failures_name_the_status_never_the_address(self):
        leak = 'https://api.telegram.org/bot' + TELEGRAM['telegramBotToken'] + '/setWebhook'
        for error, expected in [(urllib.error.HTTPError(leak, 401, 'Unauthorized', {}, None), 'HTTP 401'),
                                (urllib.error.URLError('cannot reach ' + leak), 'URLError'), (TimeoutError(leak), 'TimeoutError')]:
            with self.subTest(expected=expected):
                code, calls, output = self.run_script({'setWebhook': error})
                self.assertEqual((code, len(calls)), (1, 1))
                self.assertIn(expected, output)
        # Without its command list the bot still answers.
        code, calls, output = self.run_script({'setMyCommands': urllib.error.HTTPError(leak, 429, 'Too Many Requests', {}, None)})
        self.assertEqual((code, len(calls)), (0, 3))
        self.assertIn('HTTP 429', output)

    def test_wrong_address_is_refused(self):
        for url in [None, '', 'http://dfixture.cloudfront.net', 'https://dfixture.cloudfront.net/x', 'https://example.com']:
            with self.subTest(url=url):
                code, calls, _ = self.run_script(url=url)
                self.assertEqual((code, calls), (1, []))
        code, _, output = self.run_script({'getWebhookInfo': {'url': 'https://other.example/hook', 'pending_update_count': 0}})
        self.assertEqual(code, 1)
        self.assertNotIn('other.example', output)


class AwsPreparationTests(unittest.TestCase):
    def test_release_cli_offline(self):
        result = subprocess.run(['node', '--test', str(ROOT / 'scripts/test-aws-release.cjs')], cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_whatsapp_refresh_shell_offline(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/test-aws-release-shell.py')], cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
        if result.returncode == 77:
            self.skipTest(result.stdout.strip())
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_reviewed_network_and_runtime_scope(self):
        resources = json.loads((ROOT / 'infra/aws/stack.json').read_text())['Resources']
        ingress = resources['OriginSecurityGroup']['Properties']['SecurityGroupIngress']
        self.assertEqual(len(ingress), 1)
        self.assertEqual(ingress[0]['SourcePrefixListId'], {'Ref': 'CloudFrontPrefixListId'})
        self.assertEqual(ingress[0]['FromPort'], 80)
        self.assertEqual(resources['DataVolume']['DeletionPolicy'], 'Retain')
        self.assertTrue(resources['DataVolume']['Properties']['Encrypted'])
        self.assertEqual(resources['Host']['Properties']['MetadataOptions']['HttpTokens'], 'required')
        behavior = resources['Distribution']['Properties']['DistributionConfig']['DefaultCacheBehavior']
        self.assertEqual(behavior['ViewerProtocolPolicy'], 'redirect-to-https')
        self.assertEqual(behavior['CachePolicyId'], '4135ea2d-6df8-44a3-9df3-4b5a84be39ad')
        self.assertIn('POST', behavior['AllowedMethods'])
        statements = resources['HostRole']['Properties']['Policies'][0]['PolicyDocument']['Statement']
        grants = [statement for statement in statements if statement['Action'] == ['bedrock:InvokeModel']]
        self.assertEqual(len(grants), 3)
        model = 'anthropic.claude-haiku-4-5-20251001-v1:0'
        profile = {'Fn::Sub': 'arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:inference-profile/global.' + model}
        self.assertEqual(grants[0]['Resource'], [profile])
        self.assertEqual(grants[0]['Condition']['StringEquals'], {'aws:RequestedRegion': {'Ref': 'AWS::Region'}})
        self.assertEqual(grants[1]['Resource'], [{'Fn::Sub': 'arn:${AWS::Partition}:bedrock:${AWS::Region}::foundation-model/' + model}])
        self.assertEqual(grants[1]['Condition']['StringEquals'], {
            'aws:RequestedRegion': {'Ref': 'AWS::Region'}, 'bedrock:InferenceProfileArn': profile})
        self.assertEqual(grants[2]['Resource'], [{'Fn::Sub': 'arn:${AWS::Partition}:bedrock:::foundation-model/' + model}])
        self.assertEqual(grants[2]['Condition']['StringEquals'], {
            'aws:RequestedRegion': 'unspecified', 'bedrock:InferenceProfileArn': profile})
        self.assertTrue(all(statement['Effect'] == 'Allow' for statement in grants))
        bootstrap = resources['Host']['Properties']['UserData']['Fn::Base64']['Fn::Join'][1]
        self.assertTrue(any(isinstance(part, str) and '"model":"global.' + model + '"' in part for part in bootstrap))
        # Trial cap approved 2026-12-12: 200 Bedrock calls a day, and the stack cannot be given more.
        limit = json.loads((ROOT / 'infra/aws/stack.json').read_text())['Parameters']['DailyRequestLimit']
        self.assertEqual((limit['Default'], limit['MinValue'], limit['MaxValue']), (200, 0, 200))
        for name in ['AdminSecret', 'SessionSecret', 'OriginSecret', 'ChannelIdSecret', 'WhatsAppVerifySecret']:
            self.assertEqual(resources[name]['Properties']['GenerateSecretString']['PasswordLength'], 64)
        # The WhatsApp secret starts with empty fields that the owner fills in; all secrets outlive the stack
        # (ChannelIdSecret keys the hashed customer ids) and the host may read exactly these six.
        template = json.loads(resources['WhatsAppSecret']['Properties']['GenerateSecretString']['SecretStringTemplate'])
        self.assertEqual(template, {field: '' for field in runtime.WHATSAPP_FIELDS})
        secrets = ['AdminSecret', 'SessionSecret', 'OriginSecret', 'ChannelIdSecret', 'WhatsAppVerifySecret', 'WhatsAppSecret']
        self.assertTrue(all(resources[name]['DeletionPolicy'] == 'Retain' for name in secrets))
        readable = [statement for statement in statements if statement['Action'] == ['secretsmanager:GetSecretValue']]
        self.assertEqual(readable[0]['Resource'], [{'Ref': name} for name in secrets])
        for key, name in [('channelIdSecret', 'ChannelIdSecret'), ('whatsappVerifySecret', 'WhatsAppVerifySecret'), ('whatsappSecret', 'WhatsAppSecret')]:
            index = next(i for i, part in enumerate(bootstrap) if isinstance(part, str) and part.endswith('"' + key + '":"'))
            self.assertEqual(bootstrap[index + 1], {'Ref': name})

    def test_committed_template_matches_generator(self):
        with patch.object(Path, 'write_text') as write, contextlib.redirect_stdout(io.StringIO()):
            runpy.run_path(str(ROOT / 'infra/aws/build-template.py'))
        write.assert_called_once()
        self.assertEqual(json.loads(write.call_args.args[0]), json.loads((ROOT / 'infra/aws/stack.json').read_text()))

    def test_windows_shell_sources_are_packaged_with_linux_line_endings(self):
        with tempfile.TemporaryDirectory(prefix='kfc-shell-package-') as directory:
            root = Path(directory)
            for name in package.FILES:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(b'synthetic\r\n')
            (root / 'src').mkdir()
            (root / 'public').mkdir()
            shell = root / 'infra/aws/release.sh'
            shell.write_bytes(b'set -euo pipefail\r\nprintf "ready\\n"\r\n')
            entries = package.source_entries(root)
            self.assertEqual(entries['infra/aws/release.sh'], b'set -euo pipefail\nprintf "ready\\n"\n')
            self.assertEqual(entries['package.json'], b'synthetic\r\n')
            previous = package.ROOT
            package.ROOT = root
            try:
                self.assertEqual(package.source_entries(), entries)
            finally:
                package.ROOT = previous

    def test_archive_excludes_private_runtime_and_has_reproducible_hashes(self):
        with tempfile.TemporaryDirectory(prefix='kfc-aws-package-') as directory:
            root = Path(directory).resolve()
            root.relative_to(Path(tempfile.gettempdir()).resolve())
            self.assertTrue(root.name.startswith("kfc-aws-package-"))
            for name in package.FILES:
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text('Synthetic source\n')
            for name in ['src/app/page.tsx', 'public/test.svg', 'infra/aws/release.sh',
                         '.local/store.json', '.env.local', 'output/secret.txt', 'node_modules/private.txt', 'src/.env.private']:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('Synthetic data\n')
            previous_root, previous_output = package.ROOT, package.OUTPUT
            package.ROOT, package.OUTPUT = root, root / 'output/aws'
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    package.build()
                archive = next(package.OUTPUT.glob('*.tar.gz'))
                first = archive.read_bytes()
                with contextlib.redirect_stdout(io.StringIO()):
                    package.build()
                self.assertEqual(first, archive.read_bytes())
                with tarfile.open(archive) as packed:
                    names = packed.getnames()
                    self.assertFalse(any('.local' in name or '.env' in name or 'node_modules' in name for name in names))
                    manifest = json.load(packed.extractfile('release-manifest.json'))
                    for entry in manifest['files']:
                        self.assertEqual(hashlib.sha256(packed.extractfile(entry['path']).read()).hexdigest(), entry['sha256'])
            finally:
                package.ROOT, package.OUTPUT = previous_root, previous_output

    def test_real_release_context_contains_only_allowed_roots(self):
        entries = package.source_entries()
        self.assertIn('src/lib/aws/invocation-budget.ts', entries)
        self.assertIn('infra/aws/release.sh', entries)
        self.assertIn('infra/aws/telegram-webhook.py', entries)
        self.assertNotIn('.env.local', entries)
        self.assertFalse(any(name.startswith(('.local/', 'output/', 'node_modules/')) for name in entries))
        dockerignore = (ROOT / '.dockerignore').read_text()
        self.assertIn('**/.env*', dockerignore)
        self.assertIn('.local', dockerignore)

if __name__ == '__main__':
    unittest.main()
