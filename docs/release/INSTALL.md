# Installing OVELIO 2.0

OVELIO is sold and run as a self-hosted product. Each customer installation is one Docker Compose project with its own
PostgreSQL database, engines, worker, SMTP policy gateway, media volume and generated credentials. There is no licence
server and no vendor-controlled service in the runtime path: an installation keeps working without network access to
the vendor.

## 1. Requirements

| Item | Minimum | Recommended for a production team |
| --- | --- | --- |
| Host | Linux x86-64 VM or server with Docker Engine and the Compose v2 plugin (v2.24.4+), OpenSSL | Same, dedicated to one customer |
| CPU / memory | 2 vCPU / 6 GB RAM (the three engines, two MariaDB/PostgreSQL engine databases and OVELIO) | 4 vCPU / 8–16 GB RAM |
| Disk | 30 GB SSD | 80 GB+ SSD, plus off-host encrypted backup storage |
| Network | Inbound 80/443 for a public install; outbound SMTP relay (587 or 465) and HTTPS to configured providers | Static IP, DNS name, reverse DNS matching the sending domain |
| Email | Any authenticated SMTP relay (provider credentials, verified From domain with SPF, DKIM, DMARC) | A dedicated sending subdomain |

[Operations](OPERATIONS.md) has measured database sizing and the services in the stack.

## 2. Evaluate locally

```sh
git clone https://github.com/kierantrestain/OVELIO.git && cd OVELIO
git checkout v2.0.0
sh deploy/init-env.sh
docker compose build app
docker compose up -d --wait --wait-timeout 420
```

Open `http://localhost:3100` and sign in with `OVELIO_ADMIN_EMAIL` and `OVELIO_ADMIN_PASSWORD` from the generated `.env`.
Local email lands in Mailpit at `http://localhost:8025`; nothing leaves the machine.

## 3. Production install (HTTPS)

1. Point a DNS name at the server and allow inbound 80/443.
2. `sh deploy/init-env.sh`, then edit `.env`: set `OVELIO_HOST`, `APP_ORIGIN=https://<host>`, the `SMTP_RELAY_*`,
   `SMTP_FROM_EMAIL`, `SMTP_DKIM_SELECTOR` and `SMTP_VERIFIED_DOMAIN` settings (see the README's Production table).
3. Optional integrations, each switched on only by its own settings: Auth0 sign-in, Google/Microsoft mailboxes and
   calendars (OAuth clients), Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`), SMS and WhatsApp providers (in
   Settings, see the README).
4. Build and start:

   ```sh
   export OVELIO_COMMIT=$(git rev-parse HEAD)
   docker compose -f compose.yaml -f compose.production.yaml build app
   docker compose -f compose.yaml -f compose.production.yaml up -d --wait --wait-timeout 420
   ```

5. Verify: `curl -s https://<host>/api/health` reports `status`, the exact `commit`, the runtime `mode` (must be
   `deployment`) and `storage` (must be `postgresql`). Then in Settings check engine connections, the DNS check for the
   sending domain, and send a test email to a seed inbox.

Caddy obtains and renews certificates automatically. Engine admin interfaces, databases and the SMTP policy listener
have no published ports.

## 4. Several customers on one host

Every customer gets a separate Compose project, port pair and generated `.env`; data, credentials and volumes are not
shared. CI verifies that a second installation cannot read the first one's records.

```sh
OVELIO_PORT=3101 MAILPIT_PORT=8026 sh deploy/init-env.sh .env.client2
docker compose --env-file .env.client2 -p ovelio-client2 up -d --wait --wait-timeout 420
```

## 5. Backups and restore

```sh
sh deploy/backup.sh /secure/backups/ovelio-$(date +%F)
COMPOSE_PROJECT_NAME=ovelio-restored sh deploy/restore.sh /secure/backups/ovelio-YYYY-MM-DD
docker compose -p ovelio-restored up -d --wait --wait-timeout 420
```

Keep each backup with its matching `.env` in encrypted storage. Restore refuses a database that already has tables and
revokes sessions before start-up. CI restores a backup into a fresh project on every push.

## 6. Upgrades and rollback

Migrations are forward-only and additive; each is applied once and checksummed, so an edited migration stops start-up
instead of corrupting data.

```sh
sh deploy/backup.sh /secure/backups/pre-upgrade-$(date +%F)
git fetch --tags && git checkout v<new-version>
export OVELIO_COMMIT=$(git rev-parse HEAD)
docker compose -f compose.yaml -f compose.production.yaml build app
docker compose -f compose.yaml -f compose.production.yaml up -d --wait --wait-timeout 420
curl -s https://<host>/api/health
```

To roll back, check out the previous tag and restore the pre-upgrade backup into a fresh project (section 5), then
switch DNS or the Compose project name back. Do not run an older build against a database migrated by a newer one.

## 7. Hosted preview on Vercel

Vercel can host the developer preview (labelled sample data on an embedded or Neon/Vercel PostgreSQL). It cannot run
the worker, the SMTP gateway, queues or the engines, so it is never a production installation. `/api/health` reports
`mode: developer_preview` there.
