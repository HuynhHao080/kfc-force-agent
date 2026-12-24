import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHA = 'a' * 64
IMAGE = 'sha256:' + 'b' * 64
git = shutil.which('git')
bash = Path(git).resolve().parents[1] / 'bin/bash.exe' if os.name == 'nt' and git else shutil.which('bash')
if not bash or not Path(bash).is_file():
    print('Bash is unavailable for the shell simulation.')
    sys.exit(77)

MOCKS = r"""
flock() { test "$MODE" != overlap; }
mountpoint() { return 0; }
findmnt() { printf 'test-volume\n'; }
sleep() { :; }
mv() {
  test "$MODE" != failed_marker || return 1
  command mv "$@"
}
python3() {
  printf 'python %s\n' "$*" >> "$TRACE"
  if [[ "$*" == *telegram-webhook.py* ]]; then [[ "$MODE" != *failed_webhook ]]; return; fi
  if [[ "$*" == *runtime-config.py ]]; then printf 'new proxy\n' > "$SETTINGS/nginx.conf.next"; fi
  test "$MODE" != incomplete
}
docker() {
  printf 'docker %s\n' "$*" >> "$TRACE"
  case "$1" in
    container) test "$MODE" = interrupted ;;
    build|pull) [[ "$MODE" == full_* || "$MODE" == failed_marker ]] ;;
    image) printf '%s\n' "$IMAGE" ;;
    inspect)
      if [[ "$3" == *State.Running* ]]; then
        if [ "$MODE" = wrong_image ]; then printf 'sha256:different true\n'
        else printf '%s true\n' "$IMAGE"; fi
      else
        printf '%s\n' "$IMAGE"
      fi ;;
    exec) [[ "$MODE" != failed_health && "$MODE" != full_failed_health ]] ;;
    run)
      if [[ "$*" == *'nginx -t' ]]; then test "$MODE" != full_bad_proxy
      else test "$MODE" != failed_run; fi ;;
    rename) [[ "$MODE" != failed_rename || "$2" != kfc-app ]] ;;
  esac
}
"""

with tempfile.TemporaryDirectory(prefix='kfc-shell-release-') as tmp:
    root = Path(tmp)
    source = root / 'infra/aws'
    source.mkdir(parents=True)
    settings = root / 'settings'
    settings.mkdir()
    marker = settings / 'release-sha'
    marker.write_text(SHA + '\n')
    (settings / 'data-volume-uuid').write_text('test-volume\n')
    proxy = settings / 'nginx.conf'
    trace = root / 'trace.txt'
    executable = source / 'release.sh'
    script = (ROOT / 'infra/aws/release.sh').read_text()
    replacements = {'/etc/kfc': settings.as_posix(), '/srv/kfc': (root / 'data').as_posix(),
                    '/run/lock/kfc-release.lock': (root / 'release.lock').as_posix()}
    for old, new in replacements.items():
        script = script.replace(old, new)
    executable.write_bytes((MOCKS + script).encode())

    environment = {**os.environ, 'IMAGE': IMAGE, 'TRACE': trace.as_posix(), 'SETTINGS': settings.as_posix()}

    refreshes = [(channel, mode) for channel in ('whatsapp', 'telegram')
                 for mode in ('ready', 'incomplete', 'wrong_image', 'wrong_sha', 'overlap', 'interrupted', 'failed_run', 'failed_health', 'failed_rename')]
    for channel, mode in [*refreshes, ('telegram', 'failed_webhook')]:
        trace.write_text('')
        proxy.write_text('old proxy\n')
        result = subprocess.run([str(bash), executable.as_posix(), '--refresh-' + channel, 'c' * 64 if mode == 'wrong_sha' else SHA],
                                env={**environment, 'MODE': mode},
                                capture_output=True, text=True, check=False)
        calls = trace.read_text()
        assert 'docker build' not in calls and 'docker pull' not in calls, calls
        assert proxy.read_text() == 'old proxy\n' and 'nginx' not in calls, calls
        # Only a Telegram refresh touches the bot, and only once the new app answers.
        registers = channel == 'telegram' and mode in ('ready', 'failed_webhook')
        assert calls.count('telegram-webhook.py') == (1 if registers else 0), (channel, mode, calls)
        if mode in ('ready', 'failed_webhook'):
            assert result.returncode == 0, (result.stdout, result.stderr, calls)
            assert not registers or calls.index('docker exec ') < calls.index('telegram-webhook.py'), calls
            assert ('Telegram: webhook NOT set' in result.stdout) == (mode == 'failed_webhook'), result.stdout
            assert 'python infra/aws/runtime-config.py --require-' + channel in calls, calls
            assert 'docker stop --time 30 kfc-app' in calls, calls
            assert IMAGE in next(line for line in calls.splitlines() if line.startswith('docker run ')), calls
            assert 'docker rm -f kfc-proxy' not in calls, calls
        else:
            assert result.returncode != 0, (mode, result.stdout, result.stderr, calls)
            if mode in ('failed_run', 'failed_health'):
                assert 'docker rename kfc-app-previous kfc-app' in calls, calls
                assert 'docker start kfc-app' in calls, calls
            elif mode == 'failed_rename':
                assert 'docker start kfc-app' in calls and 'docker run ' not in calls, calls
            else:
                assert 'docker stop ' not in calls, calls
        print('PASS', channel, mode)

    next_sha = 'c' * 64
    for mode in ('full_ready', 'full_failed_webhook', 'full_bad_proxy', 'full_failed_health', 'failed_marker'):
        trace.write_text('')
        marker.write_text(SHA + '\n')
        proxy.write_text('old proxy\n')
        result = subprocess.run([str(bash), executable.as_posix(), '--release-sha', next_sha],
                                env={**environment, 'MODE': mode},
                                capture_output=True, text=True, check=False)
        calls = trace.read_text()
        assert calls.count('nginx -t') == 1, calls
        if mode != 'full_bad_proxy':
            assert f'docker build --pull -t kfc-force-agent:{next_sha}' in calls, calls
            # The proxy file is proven before the running app is touched.
            assert calls.index('nginx -t') < calls.index('docker stop '), calls
        assert calls.count('telegram-webhook.py') == (1 if mode in ('full_ready', 'full_failed_webhook') else 0), (mode, calls)
        if mode in ('full_ready', 'full_failed_webhook'):
            assert result.returncode == 0, (result.stdout, result.stderr, calls)
            assert calls.index('docker run -d --name kfc-proxy') < calls.index('telegram-webhook.py'), calls
            assert ('Telegram: webhook NOT set' in result.stdout) == (mode == 'full_failed_webhook'), result.stdout
            assert marker.read_text() == next_sha + '\n'
            assert proxy.read_text() == 'new proxy\n'
        elif mode == 'full_bad_proxy':
            # Nothing was cut over: same release marker, same app, same proxy, same proxy file.
            assert result.returncode != 0 and 'Proxy configuration is invalid' in result.stdout, (result.stdout, result.stderr)
            assert marker.read_text() == SHA + '\n' and proxy.read_text() == 'old proxy\n'
            for change in ('docker stop ', 'docker rename ', 'docker rm ', 'docker run -d'):
                assert change not in calls, (change, calls)
        else:
            assert result.returncode != 0, (result.stdout, result.stderr, calls)
            assert marker.read_text() == SHA + '\n'
            assert 'docker start kfc-app' in calls, calls
            assert proxy.read_text() == 'old proxy\n' and 'docker rm -f kfc-proxy' not in calls, calls
        assert not list(settings.glob('.release-sha.*'))
        print('PASS', mode)
