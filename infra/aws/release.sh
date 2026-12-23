set -euo pipefail
umask 077
# Supports --refresh-whatsapp
# Supports --refresh-telegram
# Supports --release-sha
refresh=
case "${1:-}" in
  "") [ "$#" -eq 0 ] || exit 1 ;;
  --release-sha) [ "$#" -eq 2 ] || exit 1 ;;
  --refresh-whatsapp) [ "$#" -eq 2 ] || exit 1; refresh=whatsapp ;;
  --refresh-telegram) [ "$#" -eq 2 ] || exit 1; refresh=telegram ;;
  *) echo 'Unknown release mode'; exit 1 ;;
esac
exec 9>/run/lock/kfc-release.lock
flock -n 9 || { echo 'A KFC release is already running'; exit 1; }
source_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$source_root"
mountpoint -q /srv/kfc || { echo 'Persistent data volume is not mounted'; exit 1; }
[ "$(findmnt -n -o UUID /srv/kfc)" = "$(cat /etc/kfc/data-volume-uuid)" ] || { echo 'Data volume identity mismatch'; exit 1; }
if [ "${1:-}" = --release-sha ]; then
  release_sha=$2
else
  release_sha=$(cat /etc/kfc/release-sha)
fi
[[ "$release_sha" =~ ^[a-f0-9]{64}$ ]] || exit 1
image="kfc-force-agent:$release_sha"
if docker container inspect kfc-app-previous >/dev/null 2>&1; then
  echo 'Previous container remains from an unfinished release'
  exit 1
fi
if [ -n "$refresh" ]; then
  [ "$2" = "$release_sha" ] || { echo 'The running release SHA changed'; exit 1; }
  image_id=$(docker image inspect --format '{{.Id}}' "$image")
  [[ "$image_id" =~ ^sha256:[a-f0-9]{64}$ ]] || { echo 'Pinned release image is missing'; exit 1; }
  [ "$(docker inspect --format '{{.Image}} {{.State.Running}}' kfc-app)" = "$image_id true" ] ||
    { echo 'The running app does not match the pinned release'; exit 1; }
  image="$image_id"
  python3 infra/aws/runtime-config.py "--require-$refresh"
else
  python3 infra/aws/runtime-config.py
  # Prove the new proxy file and build fully before stopping the running application.
  docker pull nginx:stable-alpine
  docker run --rm --network none --mount type=bind,source=/etc/kfc/nginx.conf.next,target=/etc/nginx/nginx.conf,readonly \
    nginx:stable-alpine nginx -t || { echo 'Proxy configuration is invalid. The running release was not touched.'; exit 1; }
  docker build --pull -t "$image" .
fi
# Telegram must know the public address. A failure here leaves the new release running: web chat and WhatsApp do not need it.
register_telegram() {
  python3 infra/aws/telegram-webhook.py ||
    echo 'Telegram: webhook NOT set. Fix the reason above, then run the Telegram refresh.'
}
previous=$(docker inspect --format '{{.Config.Image}}' kfc-app 2>/dev/null || true)
if [ -n "$previous" ]; then
  docker stop --time 30 kfc-app
  if ! docker rename kfc-app kfc-app-previous; then
    docker start kfc-app
    exit 1
  fi
fi
restore_previous() {
  docker rm -f kfc-app 2>/dev/null || true
  if [ -n "$previous" ]; then
    docker rename kfc-app-previous kfc-app
    docker start kfc-app
  fi
}
if ! docker run -d --name kfc-app --restart unless-stopped --network host \
  --log-opt max-size=10m --log-opt max-file=3 --env-file /etc/kfc/runtime.env \
  --mount type=bind,source=/srv/kfc/data,target=/data "$image"; then
  restore_previous
  exit 1
fi
healthy=false
for attempt in $(seq 1 30); do
  if docker exec kfc-app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    healthy=true
    break
  fi
  sleep 2
done
if [ "$healthy" != true ]; then
  restore_previous
  exit 1
fi
if [ "${1:-}" = --release-sha ]; then
  if ! marker=$(mktemp /etc/kfc/.release-sha.XXXXXX); then
    restore_previous
    exit 1
  fi
  if ! printf '%s\n' "$release_sha" > "$marker" || ! mv -fT -- "$marker" /etc/kfc/release-sha; then
    rm -f -- "$marker"
    restore_previous
    exit 1
  fi
fi
# The previous container holds only code. /srv/kfc/data remains mounted on EBS.
docker rm kfc-app-previous 2>/dev/null || true
if [ "$refresh" = whatsapp ]; then
  printf 'WhatsApp configuration refreshed. Run webhook acceptance separately.\n'
  exit 0
fi
if [ "$refresh" = telegram ]; then
  register_telegram
  printf 'Telegram configuration refreshed. Run bot acceptance separately.\n'
  exit 0
fi
mv -fT -- /etc/kfc/nginx.conf.next /etc/kfc/nginx.conf
docker rm -f kfc-proxy 2>/dev/null || true
docker run -d --name kfc-proxy --restart unless-stopped --network host \
  --log-opt max-size=10m --log-opt max-file=3 \
  --mount type=bind,source=/etc/kfc/nginx.conf,target=/etc/nginx/nginx.conf,readonly nginx:stable-alpine
register_telegram
printf 'Release started. Run HTTPS acceptance separately.\n'
