/* eslint-disable @typescript-eslint/no-require-imports -- Offline release CLI tests. */
require('./offline-network-guard.cjs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { main } = require('./aws-deploy.cjs');

const target = { ...require('../infra/aws/target.example.json'), expectedAccount: '123456789012', amiId: 'ami-0123456789abcdef0', dailyRequestLimit: 25 };
const deployed = require('../infra/aws/stack.json');
const hostId = 'i-0123456789abcdef0';
const artifact = Buffer.from('synthetic release archive');
const sha = crypto.createHash('sha256').update(artifact).digest('hex');
const checksum = Buffer.from(sha, 'hex').toString('base64');
const versionId = 'synthetic.s3.version';
const parameters = {
  AmiId: target.amiId,
  CloudFrontPrefixListId: target.cloudFrontPrefixListId,
  InstanceType: target.instanceType,
  DailyRequestLimit: String(target.dailyRequestLimit),
};

function fixture(context, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kfc-test-release-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const config = path.join(directory, 'target.json');
  const archive = path.join(directory, 'artifact.tar.gz');
  fs.writeFileSync(config, JSON.stringify(target));
  fs.writeFileSync(archive, artifact);
  const calls = [];
  const output = [];
  const stack = {
    StackStatus: 'UPDATE_COMPLETE',
    Parameters: Object.entries(parameters).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })),
    Outputs: [
      { OutputKey: 'HostId', OutputValue: hostId },
      { OutputKey: 'ArtifactBucket', OutputValue: 'fixture-artifacts' },
      { OutputKey: 'Url', OutputValue: 'https://dfixture.cloudfront.net' },
    ],
    ...overrides.stack,
  };
  const responses = {
    'sts get-caller-identity': { Account: target.expectedAccount },
    'cloudformation describe-stacks': { Stacks: [stack] },
    'cloudformation get-template': { TemplateBody: JSON.stringify(deployed) },
    's3api put-object': { VersionId: versionId, ChecksumSHA256: checksum },
    's3api head-object': { VersionId: versionId, ChecksumSHA256: checksum },
    'ssm send-command': { Command: { CommandId: 'fixture-command' } },
    ...overrides.responses,
  };
  const run = (command, flags = command.includes('-refresh') ? ['--version-id', versionId] : ['--artifact', archive]) => {
    const log = console.log;
    console.log = (message) => output.push(JSON.parse(message));
    try {
      main([command, '--config', config, '--sha256', sha, ...flags], (loaded, args) => {
        assert.deepEqual(loaded, target);
        calls.push(args);
        const operation = args.slice(0, 2).join(' ');
        assert.ok(Object.hasOwn(responses, operation), 'unexpected AWS operation: ' + operation);
        return responses[operation];
      });
    } finally {
      console.log = log;
    }
  };
  return { calls, output, run };
}

const operations = (calls) => calls.map((call) => call.slice(0, 2).join(' '));

for (const StackStatus of ['CREATE_COMPLETE', 'UPDATE_COMPLETE']) {
  test('release plan accepts ' + StackStatus + ' with unchanged parameters and template', (context) => {
    const { calls, output, run } = fixture(context, { stack: { StackStatus } });
    run('release-plan');
    assert.deepEqual(operations(calls), ['sts get-caller-identity', 'cloudformation describe-stacks', 'cloudformation get-template']);
    assert.equal(output[0].mutationPerformed, false);
    assert.equal(output[0].instance, hostId);
  });
}

test('release stops before writes when stack is updating or inference budget differs', (context) => {
  const updating = fixture(context, { stack: { StackStatus: 'UPDATE_IN_PROGRESS' } });
  assert.throws(() => updating.run('release'), /stable/);
  const mismatched = fixture(context, { stack: {
    Parameters: Object.entries({ ...parameters, DailyRequestLimit: '200' })
      .map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })),
  } });
  assert.throws(() => mismatched.run('whatsapp-refresh'), /parameters differ/);
  for (const calls of [updating.calls, mismatched.calls]) {
    assert.deepEqual(operations(calls), ['sts get-caller-identity', 'cloudformation describe-stacks']);
  }
});

test('full release pins exactly one uploaded artifact before SSM', (context) => {
  const { calls, output, run } = fixture(context);
  run('release');
  assert.deepEqual(operations(calls).slice(-2), ['s3api put-object', 'ssm send-command']);
  assert.equal(calls.at(-2).at(-1), '*');
  assert.equal(output[0].artifactVersion, versionId);
  const send = calls.at(-1);
  const commands = JSON.parse(send[send.indexOf('--parameters') + 1]).commands.join('\n');
  assert.ok(commands.includes("export KFC_RELEASE_DAILY_LIMIT='25'"));
  assert.ok(commands.includes("export KFC_PUBLIC_URL='https://dfixture.cloudfront.net'"));
  assert.ok(commands.includes("--version-id '" + versionId + "'"));
  assert.ok(commands.includes('sha256sum -c'));
  assert.ok(commands.endsWith("--release-sha '" + sha + "'"));
  assert.ok(!commands.includes('> /etc/kfc/release-sha'));
});

test('full release refuses a mismatched upload checksum before sending SSM', (context) => {
  const { calls, run } = fixture(context, { responses: { 's3api put-object': { VersionId: versionId, ChecksumSHA256: 'wrong' } } });
  assert.throws(() => run('release'), /version or SHA256/);
  assert.equal(operations(calls).at(-1), 's3api put-object');
});

test('refresh plan reads a pinned version without uploading or starting SSM', (context) => {
  const { calls, output, run } = fixture(context);
  run('whatsapp-refresh-plan');
  assert.deepEqual(operations(calls), ['sts get-caller-identity', 'cloudformation describe-stacks', 'cloudformation get-template', 's3api head-object']);
  assert.ok(calls.at(-1).includes(versionId));
  assert.equal(output[0].mutationPerformed, false);
});

test('refresh starts one SSM command, verifies the installed source and reuses the artifact', (context) => {
  const { calls, output, run } = fixture(context);
  run('whatsapp-refresh');
  assert.deepEqual(operations(calls).slice(-2), ['s3api head-object', 'ssm send-command']);
  assert.equal(output[0].commandId, 'fixture-command');
  const send = calls.at(-1);
  const commands = JSON.parse(send[send.indexOf('--parameters') + 1]).commands;
  assert.ok(commands.includes("export KFC_RELEASE_DAILY_LIMIT='25'"));
  assert.ok(commands.some((command) => command.includes('/etc/kfc/release-sha')));
  assert.ok(commands.some((command) => command.includes('sha256sum -c')));
  assert.ok(commands.some((command) => command.includes('infra/aws/runtime-config.py') && command.includes('cmp')));
  assert.ok(commands.at(-1).endsWith("--refresh-whatsapp '" + sha + "'"));
  assert.doesNotMatch(commands.join('\n'), /telegram|KFC_PUBLIC_URL/i, 'a WhatsApp refresh has nothing to do with the bot');
});

test('Telegram refresh is its own command and its plan says that it changes the bot', (context) => {
  const planned = fixture(context);
  planned.run('telegram-refresh-plan');
  assert.deepEqual(operations(planned.calls), ['sts get-caller-identity', 'cloudformation describe-stacks', 'cloudformation get-template', 's3api head-object']);
  assert.equal(planned.output[0].mutationPerformed, false);
  assert.match(planned.output[0].telegram, /webhook.*command list/);

  const { calls, run } = fixture(context);
  run('telegram-refresh');
  assert.deepEqual(operations(calls).slice(-2), ['s3api head-object', 'ssm send-command']);
  const send = calls.at(-1);
  const commands = JSON.parse(send[send.indexOf('--parameters') + 1]).commands;
  assert.ok(commands.includes("export KFC_PUBLIC_URL='https://dfixture.cloudfront.net'"));
  for (const file of ['release.sh', 'runtime-config.py', 'telegram-webhook.py'])
    assert.ok(commands.some((command) => command.includes('infra/aws/' + file) && command.includes('cmp')), file);
  const supported = commands.findIndex((command) => command.includes('# Supports --refresh-telegram'));
  assert.ok(supported >= 0 && supported < commands.findIndex((command) => command.includes('telegram-webhook.py')), 'an older package is refused with a clear reason');
  assert.ok(commands.at(-1).endsWith("--refresh-telegram '" + sha + "'"));

  const release = fixture(context);
  release.run('release-plan');
  assert.match(release.output[0].telegram, /webhook.*command list/, 'a full release says it too');
});

test('refresh refuses a wrong object version or checksum before starting SSM', (context) => {
  for (const object of [{ VersionId: 'old', ChecksumSHA256: checksum }, { VersionId: versionId, ChecksumSHA256: 'wrong' }]) {
    const { calls, run } = fixture(context, { responses: { 's3api head-object': object } });
    assert.throws(() => run('whatsapp-refresh'), /version or SHA256/);
    assert.equal(operations(calls).at(-1), 's3api head-object');
  }
});
