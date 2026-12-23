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
    trace = root / 'trace.txt'
    executable = source / 'release.sh'
    script = (ROOT / 'infra/aws/release.sh').read_text()
    replacements = {'/etc/kfc': settings.as_posix(), '/srv/kfc': (root / 'data').as_posix(),
                    '/run/lock/kfc-release.lock': (root / 'release.lock').as_posix()}
    for old, new in replacements.items():
        script = script.replace(old, new)
    executable.write_bytes((MOCKS + script).encode())

    for mode in ('ready', 'failed_webhook', 'incomplete', 'wrong_image', 'wrong_sha', 'overlap', 'interrupted', 'failed_run', 'failed_health', 'failed_rename'):
        trace.write_text('')
        result = subprocess.run([str(bash), executable.as_posix(), '--refresh-whatsapp', 'c' * 64 if mode == 'wrong_sha' else SHA],
                                env={**os.environ, 'MODE': mode, 'IMAGE': IMAGE, 'TRACE': trace.as_posix()},
                                capture_output=True, text=True, check=False)
        calls = trace.read_text()
        assert 'docker build' not in calls and 'docker pull' not in calls, calls
        # Telegram is told where to deliver only once the new app answers.
        assert calls.count('telegram-webhook.py') == (1 if mode in ('ready', 'failed_webhook') else 0), (mode, calls)
        if mode in ('ready', 'failed_webhook'):
            assert result.returncode == 0, (result.stdout, result.stderr, calls)
            assert calls.index('docker exec ') < calls.index('telegram-webhook.py'), calls
            assert ('Telegram: webhook NOT set' in result.stdout) == (mode == 'failed_webhook'), result.stdout
            assert 'python infra/aws/runtime-config.py --require-whatsapp' in calls, calls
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
        print('PASS', mode)

    next_sha = 'c' * 64
    for mode in ('full_ready', 'full_failed_webhook', 'full_bad_proxy', 'full_failed_health', 'failed_marker'):
        trace.write_text('')
        marker.write_text(SHA + '\n')
        result = subprocess.run([str(bash), executable.as_posix(), '--release-sha', next_sha],
                                env={**os.environ, 'MODE': mode, 'IMAGE': IMAGE, 'TRACE': trace.as_posix()},
                                capture_output=True, text=True, check=False)
        calls = trace.read_text()
        assert f'docker build --pull -t kfc-force-agent:{next_sha}' in calls, calls
        assert calls.count('telegram-webhook.py') == (1 if mode in ('full_ready', 'full_failed_webhook') else 0), (mode, calls)
        if mode in ('full_ready', 'full_failed_webhook'):
            assert result.returncode == 0, (result.stdout, result.stderr, calls)
            assert calls.index('docker run -d --name kfc-proxy') < calls.index('telegram-webhook.py'), calls
            assert ('Telegram: webhook NOT set' in result.stdout) == (mode == 'full_failed_webhook'), result.stdout
            assert marker.read_text() == next_sha + '\n'
            assert calls.index('nginx -t') < calls.index('docker rm -f kfc-proxy'), calls
        elif mode == 'full_bad_proxy':
            # The new app already runs; the old proxy stays in front of it and the operator sees a failed release.
            assert result.returncode != 0 and 'Proxy configuration is invalid' in result.stdout, (result.stdout, result.stderr)
            assert 'docker rm -f kfc-proxy' not in calls, calls
        else:
            assert result.returncode != 0, (result.stdout, result.stderr, calls)
            assert marker.read_text() == SHA + '\n'
            assert 'docker start kfc-app' in calls, calls
        assert not list(settings.glob('.release-sha.*'))
        print('PASS', mode)
