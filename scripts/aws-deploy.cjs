/* eslint-disable @typescript-eslint/no-require-imports -- Explicit AWS infrastructure/release CLI. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
// Trần lượt gọi Bedrock mỗi ngày cho đợt thử 5 người (duyệt 2026-12-12, ~1,6 USD/ngày). Nâng trần cần duyệt mới và sửa ở đây.
const MAX_DAILY_REQUESTS = 200;
function loadTarget(filename) {
  const target = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  const fields = ['profile', 'region', 'stackName', 'expectedAccount', 'amiId', 'cloudFrontPrefixListId', 'instanceType', 'dailyRequestLimit'];
  if (Object.keys(target).some(key => !fields.includes(key)) ||
      !/^[A-Za-z0-9_-]+$/.test(target.profile) || target.region !== 'ap-southeast-1' ||
      !/^kfc-[a-z0-9-]{1,50}$/.test(target.stackName) || !/^(\d{12})?$/.test(target.expectedAccount) ||
      !/^(ami-[a-f0-9]{17})?$/.test(target.amiId) ||
      !/^pl-[a-f0-9]+$/.test(target.cloudFrontPrefixListId) || target.instanceType !== 't3.medium' ||
      !Number.isInteger(target.dailyRequestLimit) || target.dailyRequestLimit < 0 || target.dailyRequestLimit > MAX_DAILY_REQUESTS)
    throw new Error('Invalid target. Copy infra/aws/target.example.json and set the confirmed account.');
  return target;
}
function aws(target, operation) {
  return JSON.parse(execFileSync('aws', [...operation, '--profile', target.profile, '--region', target.region, '--output', 'json', '--no-cli-pager'], {
    encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, AWS_MAX_ATTEMPTS: '1', AWS_PAGER: '' },
  }) || '{}');
}
const canonical = value => JSON.stringify(value, (key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map(name => [name, entry[name]])) : entry);
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const shellQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const parameterValues = target => ({
  AmiId: target.amiId,
  CloudFrontPrefixListId: target.cloudFrontPrefixListId,
  InstanceType: target.instanceType,
  DailyRequestLimit: String(target.dailyRequestLimit),
});
function assertTargetParameters(parameters, target) {
  const actual = Object.fromEntries((parameters ?? []).map(parameter => [parameter.ParameterKey, parameter.ParameterValue]));
  if (canonical(actual) !== canonical(parameterValues(target))) throw new Error('Stack parameters differ from the reviewed target.');
}
function assertArtifactVersion(object, sha, requestedVersion) {
  const version = object.VersionId;
  if (typeof version !== 'string' || !version || version === 'null' ||
      (requestedVersion !== undefined && requestedVersion !== version) ||
      object.ChecksumSHA256 !== Buffer.from(sha, 'hex').toString('base64'))
    throw new Error('Artifact version or SHA256 does not match. Stop before SSM.');
  return version;
}
const CHANNEL_NAMES = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
const BOT_CHANGES = 'Sets the webhook and the command list of the bot in WhatsAppSecret, if both Telegram fields are filled';
function releaseCommands(target, outputs, version, sha) {
  if (!/^[a-f0-9]{64}$/.test(sha) || !/^[a-z0-9.-]{3,63}$/.test(outputs.ArtifactBucket) || !version || version === 'null') throw new Error('Release must pin a versioned artifact.');
  const key = 'releases/' + sha + '.tar.gz';
  const archive = '/opt/kfc/artifacts/' + sha + '.tar.gz';
  const source = '/opt/kfc/releases/' + sha;
  return ['set -euo pipefail', 'umask 077', 'for attempt in $(seq 1 90); do if mountpoint -q /srv/kfc && docker info >/dev/null 2>&1; then break; fi; sleep 2; done', 'mountpoint -q /srv/kfc && docker info >/dev/null', 'mkdir -p /opt/kfc/artifacts ' + source,
    ['aws s3api get-object', '--bucket ' + shellQuote(outputs.ArtifactBucket), '--key ' + shellQuote(key), '--version-id ' + shellQuote(version), '--region ' + shellQuote(target.region), shellQuote(archive), '>/dev/null'].join(' '),
    "printf '%s  %s\\n' " + shellQuote(sha) + ' ' + shellQuote(archive) + ' | sha256sum -c -',
    'python3 - ' + shellQuote(archive) + ' ' + shellQuote(source) + " <<'PY'\n" +
      "import pathlib,sys,tarfile\nroot=pathlib.Path(sys.argv[2]).resolve()\nwith tarfile.open(sys.argv[1]) as archive:\n members=archive.getmembers()\n names=[m.name for m in members]\n assert len(names)==len(set(names))\n for member in members:\n  name=pathlib.PurePosixPath(member.name)\n  assert member.isfile() and not name.is_absolute() and '..' not in name.parts\n  (root/member.name).resolve().relative_to(root)\n archive.extractall(root,members=members)\nPY",
    "grep -Fxq '# Supports --release-sha' " + shellQuote(source + '/infra/aws/release.sh') +
      " || { echo 'Use a current release package with an explicit SHA marker.'; exit 1; }",
    'bash ' + shellQuote(source + '/infra/aws/release.sh') + ' --release-sha ' + shellQuote(sha)];
}
/** Refresh one channel ("whatsapp" or "telegram") without rebuilding. Only the Telegram refresh talks to the bot. */
function refreshCommands(sha, channel) {
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new Error('Refresh must pin the running release SHA256.');
  const archive = shellQuote('/opt/kfc/artifacts/' + sha + '.tar.gz');
  const installed = file => shellQuote('/opt/kfc/releases/' + sha + '/' + file);
  const release = installed('infra/aws/release.sh');
  const files = ['infra/aws/release.sh', 'infra/aws/runtime-config.py', ...(channel === 'telegram' ? ['infra/aws/telegram-webhook.py'] : [])];
  return ['set -euo pipefail', 'umask 077',
    '[ "$(cat /etc/kfc/release-sha)" = ' + shellQuote(sha) + ' ]',
    "printf '%s  %s\\n' " + shellQuote(sha) + ' ' + archive + ' | sha256sum -c -',
    "grep -Fxq '# Supports --refresh-" + channel + "' " + release +
      " || { echo 'The installed release does not support a " + CHANNEL_NAMES[channel] + "-only refresh.'; exit 1; }",
    ...files.map(file => 'tar -xOf ' + archive + ' ' + file + ' | cmp - ' + installed(file)),
    'bash ' + release + ' --refresh-' + channel + ' ' + shellQuote(sha)];
}
function assertCreateChangeSet(change, stackState, stored, reviewed, target) {
  if (stackState !== 'REVIEW_IN_PROGRESS' || change.Status !== 'CREATE_COMPLETE' || change.ExecutionStatus !== 'AVAILABLE' || change.NextToken)
    throw new Error('Unexpected CREATE change set state.');
  if (canonical(stored) !== canonical(reviewed)) throw new Error('Change set template differs from reviewed source.');
  const changes = change.Changes ?? [];
  const names = changes.map(entry => entry.ResourceChange?.LogicalResourceId);
  if (new Set(names).size !== names.length || names.length !== Object.keys(reviewed.Resources).length ||
      changes.some(entry => entry.ResourceChange?.Action !== 'Add' ||
        reviewed.Resources[entry.ResourceChange.LogicalResourceId]?.Type !== entry.ResourceChange.ResourceType))
    throw new Error('Change set must add exactly the reviewed resources.');
  assertTargetParameters(change.Parameters, target);
}
function main(argv = process.argv.slice(2), callAws = aws) {
  const [command = 'plan', ...values] = argv;
  const args = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!['--config', '--change-set', '--artifact', '--sha256', '--version-id'].includes(values[index]) || !values[index + 1]) throw new Error('Unknown or incomplete deployment argument.');
    args[values[index]] = values[index + 1];
  }
  const channel = /^(whatsapp|telegram)-refresh(-plan)?$/.exec(command)?.[1];
  const refresh = !!channel;
  if (!refresh && !['plan', 'prepare', 'execute', 'release-plan', 'release'].includes(command))
    throw new Error('Use plan, prepare, execute, release-plan, release, whatsapp-refresh-plan, whatsapp-refresh, telegram-refresh-plan or telegram-refresh.');
  if (refresh && (!args['--version-id'] || args['--version-id'] === 'null' || args['--artifact'] || !/^[a-f0-9]{64}$/.test(args['--sha256'] || '')))
    throw new Error('Provide the deployed --sha256 and --version-id without --artifact for a channel refresh.');
  if (!refresh && args['--version-id']) throw new Error('--version-id is only supported for a channel refresh.');
  const target = loadTarget(path.resolve(args['--config'] || path.join(root, 'infra/aws/target.example.json')));
  const run = operation => callAws(target, operation);
  const identity = run(['sts', 'get-caller-identity']);
  const template = fs.readFileSync(path.join(root, 'infra/aws/stack.json'));
  if (command !== 'plan' && (!target.expectedAccount || target.expectedAccount !== identity.Account)) throw new Error('Confirm the exact AWS account in the private target file before mutations.');
  if (target.expectedAccount && target.expectedAccount !== identity.Account) throw new Error('AWS account mismatch.');
  if (command !== 'plan' && !target.amiId) throw new Error('Pin the reviewed AMI ID in the private target file.');
  if (command === 'plan') {
    const amiId = target.amiId || run(['ssm', 'get-parameter', '--name', '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64']).Parameter.Value;
    const image = run(['ec2', 'describe-images', '--image-ids', amiId, '--owners', 'amazon']).Images?.[0];
    if (!image || image.State !== 'available' || image.Architecture !== 'x86_64') throw new Error('Expected an available Amazon x86_64 image.');
    const report = { accountLast4: identity.Account.slice(-4), accountConfirmed: !!target.expectedAccount,
      region: target.region, stackName: target.stackName, templateSha256: digest(template),
      proposedAmiId: amiId, amiPinned: !!target.amiId,
      resources: Object.keys(JSON.parse(template).Resources).length, instanceType: target.instanceType,
      dailyInferenceRequests: target.dailyRequestLimit, mutationPerformed: false,
      persistentData: '20 GiB encrypted EBS, retained on replacement/deletion',
      nextStep: 'Review costs and target; prepare a CREATE change set after approval' };
    fs.mkdirSync(path.join(root, 'output/verification'), { recursive: true });
    const reportName = 'aws-deployment-plan-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    fs.writeFileSync(path.join(root, 'output/verification', reportName), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (command === 'prepare') {
    const name = 'kfc-create-' + Date.now();
    const parameters = Object.entries(parameterValues(target)).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue }));
    const result = run(['cloudformation', 'create-change-set', '--stack-name', target.stackName, '--change-set-name', name,
      '--change-set-type', 'CREATE', '--capabilities', 'CAPABILITY_IAM', '--template-body', 'file://' + path.join(root, 'infra/aws/stack.json'), '--parameters', JSON.stringify(parameters)]);
    console.log(JSON.stringify({ changeSet: name, id: result.Id, executed: false }, null, 2));
    return;
  }
  if (command === 'execute') {
    if (!/^kfc-create-\d+$/.test(args['--change-set'] || '')) throw new Error('An explicitly named KFC CREATE change set is required.');
    const options = ['--stack-name', target.stackName, '--change-set-name', args['--change-set']];
    const change = run(['cloudformation', 'describe-change-set', ...options]);
    const stackState = run(['cloudformation', 'describe-stacks', '--stack-name', target.stackName]).Stacks[0].StackStatus;
    const stored = run(['cloudformation', 'get-template', ...options]).TemplateBody;
    assertCreateChangeSet(change, stackState, typeof stored === 'string' ? JSON.parse(stored) : stored, JSON.parse(template), target);
    run(['cloudformation', 'execute-change-set', ...options]);
    console.log(JSON.stringify({ executed: true, stackName: target.stackName, nextStep: 'Monitor CREATE_COMPLETE before releasing source.' }));
    return;
  }
  const stack = run(['cloudformation', 'describe-stacks', '--stack-name', target.stackName]).Stacks[0];
  if (!['CREATE_COMPLETE', 'UPDATE_COMPLETE'].includes(stack.StackStatus)) throw new Error('Release requires a stable CREATE_COMPLETE or UPDATE_COMPLETE pilot stack.');
  assertTargetParameters(stack.Parameters, target);
  const outputs = Object.fromEntries(stack.Outputs.map(value => [value.OutputKey, value.OutputValue]));
  if (!/^i-[a-f0-9]{17}$/.test(outputs.HostId) || !/^[a-z0-9.-]{3,63}$/.test(outputs.ArtifactBucket) ||
      !/^https:\/\/[a-z0-9]+\.cloudfront\.net$/.test(outputs.Url))
    throw new Error('Stack is missing reviewed pilot outputs.');
  const deployed = run(['cloudformation', 'get-template', '--stack-name', target.stackName]).TemplateBody;
  if (canonical(typeof deployed === 'string' ? JSON.parse(deployed) : deployed) !== canonical(JSON.parse(template))) throw new Error('Deployed stack template differs from the reviewed source.');

  const sha = refresh ? args['--sha256'] : digest(fs.readFileSync(path.resolve(args['--artifact'] || '')));
  if (args['--sha256'] !== sha) throw new Error('Artifact digest mismatch.');
  if (command === 'release-plan') {
    console.log(JSON.stringify({ sha256: sha, instance: outputs.HostId, url: outputs.Url, telegram: BOT_CHANGES, mutationPerformed: false }, null, 2));
    return;
  }
  const object = ['--bucket', outputs.ArtifactBucket, '--key', 'releases/' + sha + '.tar.gz', '--expected-bucket-owner', target.expectedAccount];
  const artifactVersion = refresh
    ? assertArtifactVersion(run(['s3api', 'head-object', ...object, '--version-id', args['--version-id'], '--checksum-mode', 'ENABLED']), sha, args['--version-id'])
    : assertArtifactVersion(run(['s3api', 'put-object', ...object,
      '--body', path.resolve(args['--artifact']), '--checksum-algorithm', 'SHA256', '--if-none-match', '*']), sha);
  if (refresh && command.endsWith('-plan')) {
    console.log(JSON.stringify({ sha256: sha, artifactVersion, instance: outputs.HostId, url: outputs.Url,
      telegram: channel === 'telegram' ? BOT_CHANGES : 'unchanged', mutationPerformed: false }, null, 2));
    return;
  }
  const commands = ['export KFC_RELEASE_DAILY_LIMIT=' + shellQuote(String(target.dailyRequestLimit)),
    // Where Telegram delivers. A WhatsApp refresh does not touch the bot, so it does not get the address.
    ...(channel === 'whatsapp' ? [] : ['export KFC_PUBLIC_URL=' + shellQuote(outputs.Url)]),
    ...(refresh ? refreshCommands(sha, channel) : releaseCommands(target, outputs, artifactVersion, sha))];
  const comment = refresh ? 'KFC ' + CHANNEL_NAMES[channel] + ' runtime refresh ' : 'KFC source release ';
  const commandResult = run(['ssm', 'send-command', '--document-name', 'AWS-RunShellScript', '--instance-ids', outputs.HostId,
    '--parameters', JSON.stringify({ commands }), '--timeout-seconds', '3600', '--comment', comment + sha.slice(0, 12)]);
  console.log(JSON.stringify({ commandId: commandResult.Command.CommandId, artifactVersion, sha256: sha, url: outputs.Url,
    nextStep: refresh ? 'Monitor this SSM command, then run HTTPS and ' + CHANNEL_NAMES[channel] + ' acceptance.' :
      'Monitor this SSM command, then run HTTPS and AI acceptance. No inference is invoked by this CLI.' }, null, 2));
}
module.exports = { loadTarget, releaseCommands, assertCreateChangeSet, main };
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'AWS deployment preparation failed');
    process.exitCode = 1;
  }
}
