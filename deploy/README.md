# Hetzner Server Runbook

Production runs on a single Hetzner VM (Docker + Caddy); Supabase (Mumbai) is the DB/storage.
The move from Vercel was completed in 2026-03 — Vercel is no longer used. Sections 1–9 below
describe how the server was set up and how to rebuild it from scratch.
All functionality preserved: Payme + Click webhooks, Telegram support webhook, Telegram login,
admin panel, two-phase loading, force-dynamic SSR.

## 1. Provision the server

- Hetzner Cloud Console → New Server
  - Image: **Ubuntu 24.04**
  - Type: **CPX21** (3 vCPU, 4 GB RAM, 80 GB disk) — start here, scale later
  - Location: **Falkenstein** (or Helsinki — both have similar latency to Supabase Mumbai)
  - SSH key: add yours
  - Backups: **enabled** (20% surcharge, worth it)
- Note the IPv4 address.

## 2. Initial server setup

SSH in as `root` and run the bootstrap:

```bash
scp deploy/setup-server.sh root@<IP>:/root/
ssh root@<IP> bash /root/setup-server.sh
```

This installs Docker, creates a `deploy` user, enables UFW (22/80/443), sets up 2 GB swap,
and turns on unattended security upgrades.

## 3. Copy compose files

From your laptop:

```bash
scp docker-compose.yml Caddyfile deploy@<IP>:/opt/ailem/
ssh deploy@<IP>
cd /opt/ailem
```

## 4. Create `/opt/ailem/.env` (production secrets)

Values: the current `/opt/ailem/.env` on the server, or the encrypted off-server backup (see
`~/ailem-backups/*-env/RESTORE.md` on the owner's Mac). Server-only secrets stay out of the bundle:

```dotenv
# Public (also baked into client bundle at build time via GH Actions)
NEXT_PUBLIC_SUPABASE_URL=https://jbdzhwenzedlwbdpguyt.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
NEXT_PUBLIC_PAYME_MERCHANT_ID=...
NEXT_PUBLIC_PAYME_TEST_MODE=false
NEXT_PUBLIC_APP_URL=https://www.ailem.uz
NEXT_PUBLIC_CLICK_MERCHANT_ID=...
NEXT_PUBLIC_CLICK_SERVICE_ID=...
NEXT_PUBLIC_CLICK_TEST_MODE=false


# Server-only (never exposed to client)
SUPABASE_SERVICE_ROLE_KEY=...
TELEGRAM_BOT_TOKEN=...            # bot token — server-only, NEVER as NEXT_PUBLIC_
TELEGRAM_WEBHOOK_SECRET=...       # REQUIRED: without it the support webhook answers 403 to every update;
                                  # must equal the secret_token given to setWebhook (see deploy/TELEGRAM_TOKEN_ROTATION.md)
PAYME_KEY=...
PAYME_TEST_KEY=...
PAYME_ADDITIONAL_KEYS=
CLICK_SERVICE_ID=...
CLICK_SECRET_KEY=...
```

```bash
chmod 600 /opt/ailem/.env
```

## 5. GitHub repository secrets

Add these in **Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `SSH_HOST` | Hetzner VM IP |
| `SSH_USER` | `deploy` |
| `SSH_KEY` | private SSH key (matching the public key on the server) |
| `SSH_PORT` | `22` (optional) |
| `NEXT_PUBLIC_SUPABASE_URL` | … |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | … |
| `NEXT_PUBLIC_PAYME_MERCHANT_ID` | … |
| `NEXT_PUBLIC_PAYME_TEST_MODE` | `false` |
| `NEXT_PUBLIC_APP_URL` | `https://www.ailem.uz` |
| `NEXT_PUBLIC_CLICK_MERCHANT_ID` | … |
| `NEXT_PUBLIC_CLICK_SERVICE_ID` | … |
| `NEXT_PUBLIC_CLICK_TEST_MODE` | … |

(`GITHUB_TOKEN` is provided automatically.)

## 6. First deploy

Push to `main` (or run the workflow manually). The pipeline:

1. Builds the multi-stage Docker image with public env vars baked in
2. Pushes to `ghcr.io/<owner>/ailem-bot:sha-<short>` + `:latest`
3. SSHes to the VM, pulls the new image, and runs `docker compose up -d`

Verify on the VM:

```bash
ssh deploy@<IP>
cd /opt/ailem
docker compose ps
docker compose logs -f app
```

## 7. Test on a staging hostname

Before flipping DNS, add a temp A record `staging.ailem.uz → <IP>` and add it to the Caddyfile.
Run the full QA checklist:

- [ ] Homepage loads, products render, images load from Supabase CDN
- [ ] Telegram sign-in works (Allowed URLs in BotFather and an image built with the staging `NEXT_PUBLIC_APP_URL`, or skip and verify after cutover)
- [ ] Add to cart → checkout → Payme test payment → status page shows approved
- [ ] Cart cleared + bonus deducted **only after** approval
- [ ] BTS delivery, self-pickup, Yandex flows
- [ ] Manual payment screenshot upload
- [ ] Admin login → orders, products, audit log
- [ ] Two-way support chat (open chat, send message, reply from Telegram)
- [ ] `/api/payme-webhook` reachable and rejects calls without the key: `curl -s -X POST https://staging.ailem.uz/api/payme-webhook -H 'content-type: application/json' -d '{}'` → JSON-RPC error `-32504`

## 8. DNS cutover

1. **Lower TTL** on `ailem.uz` and `www.ailem.uz` A records to 60s. Wait for old TTL.
2. **Flip A records** to the Hetzner IP.
3. Caddy auto-issues TLS certs within ~30 s.
4. Confirm: `curl -I https://www.ailem.uz` → `200`, valid cert.

## 9. Re-register webhooks

The URLs don't change (same domain), but reconfirm:

```bash
# Telegram support webhook
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://www.ailem.uz/api/support/webhook"

# Telegram bot main webhook (if used)
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

Payme/Click merchant dashboards: confirm callback URLs still point to
`https://www.ailem.uz/api/payme-webhook` and `/api/click-webhook`.

Telegram sign-in (OpenID Connect), once, before the release that has it:

1. BotFather → the bot → Login Widget → Allowed URLs: `https://www.ailem.uz` and
   `https://www.ailem.uz/api/auth/telegram/callback`. Keep RS256 as the signing algorithm.
2. Put the Client ID and the Client Secret shown there into `/opt/ailem/.env` as `TELEGRAM_OIDC_CLIENT_ID` and
   `TELEGRAM_OIDC_CLIENT_SECRET`. Never print or paste the secret anywhere else.

Without them the deploy stops before it touches the running container. A site started without them works, but
`/login` offers only to continue as a guest.

## 10. Vercel (historical)

Done: the Vercel project is no longer used. Nothing to do.

## Rollback

App only (migrations stay — each release note says which ones must never be undone):

```bash
cd /opt/ailem
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=sha-<previous>/' .deploy.env
docker compose --env-file .deploy.env pull app && docker compose --env-file .deploy.env up -d app
```

or re-run the deploy workflow for an older commit / branch (`gh workflow run deploy.yml --ref <ref>`).
**Rolling back below 2.2.0** (to `sha-e481831`, 2.1.1) also brings back two faults: nobody can sign in on the website,
and `/login?returnTo=/example.com` leaves for another site. Follow it soon with a release that keeps the `returnTo`
fix (`ebbaf26`, PR #124).

Check: `grep IMAGE_TAG .deploy.env` and `docker compose --env-file .deploy.env ps` (healthy).

## Operations cheat sheet

```bash
# Tail app logs
docker compose -f /opt/ailem/docker-compose.yml logs -f app

# Requests refused with 429, per counter: one line a minute, only if there were
# any. A new container starts an empty log, so read it before a deployment.
docker compose -f /opt/ailem/docker-compose.yml logs -t --no-log-prefix app | grep rate_limited

# Tail Caddy / TLS issuance
docker compose -f /opt/ailem/docker-compose.yml logs -f caddy

# Force redeploy current image
cd /opt/ailem && docker compose up -d --force-recreate app

# Disk / memory
df -h ; free -h ; docker system df

# Prune old images
docker image prune -a -f --filter "until=168h"
```

## Things that DON'T need to change

- Supabase project, RLS, storage, RPCs (`get_essential_data`)
- All API routes (`/api/payme-webhook`, `/api/click-webhook`, `/api/support/*`, etc.)
- `proxy.js` (`?admin=true` → `/admin`)
- `force-dynamic` rendering
- Image domain config (`next.config.mjs`)
- DB migrations in `supabase-migrations/`
