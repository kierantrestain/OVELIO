#!/bin/sh
# OVELIO 3.0 upgrade and rollback acceptance (O3F-). Proves an existing 2.0 customer can upgrade in place and roll back:
#   1. Start the 2.0 stack (BASE_DIR, a checkout of the 2.0 commit) and create real records with its integration and
#      Compose browser suites.
#   2. Back it up with deploy/backup.sh.
#   3. Replace the app image with this checkout (3.0) on the same volumes; the migrate service applies 080+ in place.
#   4. Check every 2.0 record survived (verify-state persisted) and run the 3.0 integration suite against the upgraded data.
#   5. Roll back: restore the 2.0 backup into a fresh project with the 2.0 image and check the records again.
# Usage: BASE_DIR=/path/to/ovelio-2.0 sh scripts/upgrade-acceptance.sh LOG_DIR
# SKIP_BUILD=1 uses ovelio-local:2.0.0 and ovelio-local:3.0.0 images built beforehand (for example where image builds need
# an extra CA certificate); everything else is unchanged.
set -eu
log=${1:?Usage: BASE_DIR=... sh scripts/upgrade-acceptance.sh LOG_DIR}
base=${BASE_DIR:?Set BASE_DIR to a checkout of the 2.0 commit}
here=$(pwd)
mkdir -p "$log"
log=$(cd "$log" && pwd)
project=ovelio-upgrade
step() { printf '\n== %s (%s)\n' "$1" "$(date -u +%H:%M:%S)" | tee -a "$log/steps.log"; }

step "2.0: environment and image"
cd "$base"
[ -f .env ] || sh deploy/init-env.sh
[ "${SKIP_BUILD:-}" = 1 ] || OVELIO_COMMIT=$(git rev-parse HEAD) docker compose -p "$project" build app >"$log/base-build.log" 2>&1
step "2.0: start stack"
OVELIO_COMMIT=$(git rev-parse HEAD) docker compose -p "$project" up -d --wait --wait-timeout 600 >"$log/base-up.log" 2>&1
curl -fsS http://localhost:3100/api/health | tee "$log/base-health.json"; echo
step "2.0: integration and Compose browser suites create records (as CI does)"
COMPOSE_PROJECT_NAME=$project npm run test:integration >"$log/base-integration.log" 2>&1
COMPOSE_PROJECT_NAME=$project npx playwright test --trace off >"$log/base-e2e.log" 2>&1
step "2.0: backup"
rm -rf "$log/backup"
COMPOSE_PROJECT_NAME=$project sh deploy/backup.sh "$log/backup" >"$log/backup.log" 2>&1
cp -r test-results "$log/base-test-results"

step "3.0: upgrade in place on the same volumes"
cd "$here"
cp "$base/.env" .env
rm -rf test-results && cp -r "$log/base-test-results" test-results
[ "${SKIP_BUILD:-}" = 1 ] || OVELIO_COMMIT=$(git rev-parse HEAD) docker compose -p "$project" build app >"$log/upgrade-build.log" 2>&1
OVELIO_COMMIT=$(git rev-parse HEAD) docker compose -p "$project" up -d --wait --wait-timeout 600 >"$log/upgrade-up.log" 2>&1
curl -fsS http://localhost:3100/api/health | tee "$log/upgrade-health.json"; echo
docker compose -p "$project" logs migrate >"$log/upgrade-migrate.log" 2>&1
docker compose -p "$project" exec -T ovelio-db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT name FROM schema_migrations ORDER BY name"' >"$log/upgrade-migrations.txt"
step "3.0: 2.0 records survived the upgrade"
node --import tsx test/integration/verify-state.ts persisted >"$log/upgrade-verify.log" 2>&1
step "3.0: integration suite on upgraded data"
COMPOSE_PROJECT_NAME=$project npm run test:integration >"$log/upgrade-integration.log" 2>&1
COMPOSE_PROJECT_NAME=$project npx playwright test --trace off >"$log/upgrade-e2e.log" 2>&1
docker compose -p "$project" down >"$log/upgrade-down.log" 2>&1

step "Rollback: restore the 2.0 backup with the 2.0 image"
cd "$base"
rm -rf test-results && cp -r "$log/base-test-results" test-results
COMPOSE_PROJECT_NAME=ovelio-rollback sh deploy/restore.sh "$log/backup" >"$log/rollback-restore.log" 2>&1
OVELIO_COMMIT=$(git rev-parse HEAD) docker compose -p ovelio-rollback up -d --wait --wait-timeout 600 >"$log/rollback-up.log" 2>&1
curl -fsS http://localhost:3100/api/health | tee "$log/rollback-health.json"; echo
node --import tsx test/integration/verify-state.ts persisted >"$log/rollback-verify.log" 2>&1
docker compose -p ovelio-rollback down >"$log/rollback-down.log" 2>&1
step "PASS: upgrade and rollback"
