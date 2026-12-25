#!/usr/bin/env bash
# Build apps/site and publish it (plus the feedback relay) to the VPS that serves hayzen.ca.
# Usage: HAYZEN_DEPLOY_HOST=user@host apps/site/deploy/deploy.sh   (from WSL or any shell with your SSH key)
# site/ is swapped as a whole directory; containers are recreated because a bind mount keeps
# pointing at the old directory after a rename. /var/www/hayzen/.env is never touched.
set -euo pipefail
: "${HAYZEN_DEPLOY_HOST:?set HAYZEN_DEPLOY_HOST=user@host}"
DIR="${HAYZEN_DEPLOY_DIR:-/var/www/hayzen}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="$(cd "$HERE/.." && pwd)"

if [[ ! "$DIR" =~ ^/[A-Za-z0-9._/-]+$ ]]; then
  echo "Invalid HAYZEN_DEPLOY_DIR: $DIR" >&2
  exit 1
fi

RELEASED="$(bash "$HERE/released-universities.sh")"
(cd "$SITE" && VITE_RELEASED_UNIVERSITIES="$RELEASED" pnpm build)

tar -C "$SITE" -czf - dist -C "$HERE" compose.yml nginx.conf feedback \
  | ssh "$HAYZEN_DEPLOY_HOST" "set -euo pipefail; mkdir -p '$DIR' && cd '$DIR' \
      && rm -rf site.new && mkdir site.new && tar -xzf - -C site.new \
      && mv site.new/compose.yml site.new/nginx.conf . \
      && rm -rf feedback.old && { [ -d feedback ] && mv feedback feedback.old || true; } && mv site.new/feedback feedback \
      && rm -rf site.old && { [ -d site ] && mv site site.old || true; } && mv site.new/dist site && rm -rf site.new \
      && if docker compose up -d --build --force-recreate; then rm -rf site.old feedback.old; else rm -rf site feedback; [ -d site.old ] && mv site.old site; [ -d feedback.old ] && mv feedback.old feedback; exit 1; fi \
      && if id -u hayzen-deploy >/dev/null 2>&1; then chgrp -R hayzen-deploy site && chmod -R g+rwX site && find site -type d -exec chmod g+s {} +; fi"
echo "Deployed to $HAYZEN_DEPLOY_HOST:$DIR"
