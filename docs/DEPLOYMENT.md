# Deployment

How to run this in production, the environment matrix, and what to do when it breaks.

Two paths exist. Both are real; one is simpler and is what the current deployment uses.

---

## 1. The two paths

| | Docker Compose | Node gateway |
| --- | --- | --- |
| Files | `infra/docker-compose.yml`, `infra/Dockerfile.server`, `infra/Dockerfile.web`, `infra/nginx/default.conf` | `scripts/serve.mjs` + a process supervisor |
| Manages | Postgres, Redis, server, web+nginx | Assumes Postgres and Redis are reachable; runs the server and the gateway |
| Isolation | Full | None — processes on the host |
| Used by | A normal server with Docker | The current deployment, on a host without nginx |
| Verified | Built and brought up on a real host, with a full 30-player game played through nginx (see §6) | Running in production right now |

Choose Compose for a new deployment. Choose the Node gateway when Docker is unavailable and one origin
is enough.

---

## 2. Environment matrix

Every value below is read by `apps/server/src/config/env.ts` and validated by a Zod schema at boot: a
bad value fails fast with the field name, rather than misbehaving at 8pm in front of a room.

### Required in production

| Variable | Example | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Anything else turns on development fallbacks |
| `JWT_SECRET` | 48+ random bytes, base64 | **Boot fails if unset in production.** Rotating it logs out every admin, and does not break players, whose session tokens are separate |
| `DATABASE_URL` | `postgres://user:pass@host:5432/party` | Migrations run at boot; a failure stops the boot |
| `REDIS_URL` | `redis://host:6379` | Optional: the server runs degraded without it (see §5), with `party_redis_healthy 0` |
| `PUBLIC_WEB_URL` | `https://party.example.com` | Used for join links and QR codes. Wrong value = every QR code points at the wrong host |
| `CORS_ORIGINS` | `https://party.example.com` | Comma-separated. An origin not listed is refused; there is no wildcard mode |

### Tuning, with defaults

| Variable | Default | Reach for it when |
| --- | --- | --- |
| `PORT` | 4000 | Port clash with another service |
| `HOST` | `0.0.0.0` | Container binds; a bare host may prefer `127.0.0.1` behind a proxy |
| `LOG_LEVEL` | `info` | `debug` while diagnosing; `warn` to cut volume |
| `RATE_LIMIT_JOINS_PER_MINUTE` | 600 | A venue reports guests being refused — but check it is not a real flood first |
| `RATE_LIMIT_ROOMS_PER_MINUTE` | 120 | |
| `RATE_LIMIT_GAME_STARTS_PER_MINUTE` | 300 | |
| `RATE_LIMIT_INTENTS_PER_SECOND` | 20 | A very fast trivia round on a slow phone |
| `MAX_MESSAGE_BYTES` | 262144 | Draw strokes are the largest frames; lowering this breaks drawing |
| `OUTBOUND_HIGH_WATER_BYTES` | 262144 | Above this, state frames are coalesced per socket. Lower it if a big room's bandwidth is the bottleneck |
| `ROOM_IDLE_TTL_SECONDS` | 3600 | How long an empty room survives |
| `SNAPSHOT_TTL_SECONDS` | 300 | Redis snapshot lifetime |
| `SHUTDOWN_GRACE_MS` | 10000 | Time to drain in-flight work on SIGTERM |

`scripts/serve.mjs` additionally reads `WEB_DIR` (default `apps/web/dist`), `API_PORT` (4000),
`API_HOST` (`127.0.0.1`) and `PORT` (8080).

### Per environment

| | Development | Staging | Production |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | `production` | `production` |
| `JWT_SECRET` | unset (random per process, warns) | generated per deploy | generated once, stored in a secret manager |
| `DATABASE_URL` | `postgres://party:party@localhost:5432/party` | own database | own database, tuned |
| `REDIS_URL` | `redis://localhost:6379` | own instance | own instance, persistence off (snapshots are expendable) |
| `PUBLIC_WEB_URL` | `http://localhost:5173` | `https://staging.example.com` | `https://party.example.com` |
| `LOG_LEVEL` | `debug` | `info` | `info` |
| Seed data | `pnpm seed` | `pnpm seed` | **never** |

The seed script, `scripts/seed-demo.mjs`, writes demo tenants and accounts with a known password and
refuses to run when `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=1` is also set. The override
exists because a staging environment is sometimes production-shaped; the escape hatch is deliberate and
loud, and a shell history records it.

---

## 3. Docker Compose

```bash
cd infra
docker compose -f docker-compose.yml up -d --build
docker compose -f docker-compose.yml ps    # postgres, redis and server report healthy
curl -f http://localhost:8080/healthz
```

There is no `.env.example` in the repository; set the variables from the matrix in §2, either in an
`infra/.env` file next to the compose file or in the shell. The compose file has defaults for local use
and they are **not** production values — `JWT_SECRET` in particular has a recognisable development
default that must be replaced.

Services and ports (host-side, overridable):

| Service | Host port | Notes |
| --- | --- | --- |
| `postgres` | 5432 | Data in the `pgdata` volume |
| `redis` | 6379 | `appendonly no`, `allkeys-lru`: snapshots are cache, not truth |
| `server` | 3001 | Behind nginx; not exposed publicly in a real deployment |
| `web` | 8080 | nginx serving the built app and proxying to `server`. Waits for the server to *start*, not to be healthy, because nginx serves static files regardless; a request arriving before the server is ready gets a 502 from the proxy and succeeds on retry |

nginx serves the static build and proxies `/api/*` and `/socket.io/*` with the WebSocket upgrade
headers, and applies the same security headers as `scripts/serve.mjs`.

---

## 4. The Node gateway

What the current deployment runs:

```bash
pnpm build
node apps/server/dist/index.js          # :4000
node scripts/serve.mjs                  # :8080, serves apps/web/dist and proxies the API
```

`scripts/serve.mjs` is deliberately small: static files with correct caching (`/assets/*` for a year,
`index.html` and `sw.js` never), the CSP and the other security headers, path-traversal rejection, and a
transparent proxy for `/api`, `/socket.io` and `/metrics`. It is ~200 lines, which is the point — it is
readable in one sitting and there is no config surface to get wrong.

A supervisor is required; nothing here restarts itself. The deployment uses a small start script that
launches both processes and reports both health codes.

---

## 5. Migrations, backups, recovery

### Migrations

Migrations live in `apps/server/src/db/schema.ts` as a numbered `MIGRATIONS` list, and are applied
automatically at boot by `db.migrate()`, in order, recording what it applied and the resulting
`SCHEMA_VERSION`. A failed migration aborts boot rather than serving against a half-migrated schema.

There is **no advisory lock**: two instances starting simultaneously against the same database could
both attempt the same migration. In the current single-process deployment this cannot happen. It would
matter the moment a second server process is added, and the fix belongs at that point.

**Rollback:** there are no down migrations. This is deliberate — a down migration is rarely tested and
often wrong, and a wrong rollback destroys data. The procedure is:

1. Stop the server (it will not start against the wrong schema anyway).
2. Restore the backup taken before the deploy (§ below).
3. Start the previous image.

Write migrations so the previous version can still run: add columns as nullable, backfill, and only
then make them required in a later deploy. A migration that breaks the old code has no rollback that
does not lose data.

### Backups

Postgres is the only source of truth. Redis holds snapshots that regenerate.

```bash
docker compose exec -T postgres pg_dump -U party -Fc party > backup-$(date +%F).dump
```

Restore:

```bash
docker compose exec -T postgres pg_restore -U party -d party --clean --if-exists < backup.dump
```

Run the dump daily and verify it: a backup that has never been restored is not a backup. Restore into a
scratch database and run `pnpm --filter @party/server test` against it.

What is not backed up, and why: in-flight games, because the room is live and a restored game would be
stale anyway; and player session tokens, because players rejoin with a code.

### Graceful shutdown

`SIGTERM` stops accepting new connections, closes idle ones, broadcasts a reason to connected clients so
they show "reconnecting" instead of a mystery spinner, drains for `SHUTDOWN_GRACE_MS`, then exits.
`SIGKILL` after that; the platform was built to survive it (see `docs/RELIABILITY.md`).

---

## 6. What was verified, and how

Statements in this document that were actually run on the deployed host:

| Claim | How |
| --- | --- |
| Compose builds both images | `docker compose build` on the deployed host: both images built, exit 0 |
| Compose brings up a working stack | `docker compose up -d`: all four containers healthy (`postgres`, `redis`, `server` reporting healthy; `web` up) |
| The stack serves the app and the API through nginx | `/`, `/healthz`, `/api/public/config`, `/host` all 200 on the web port |
| A full game runs through nginx, not just the raw server | The complete P4 trivia suite — 30 players, 5 questions, 150 answers, reveal secrecy, the score formula recomputed independently, final ordering — passed against the compose stack's web port |
| The Node gateway serves the app and proxies the API | Live: `/`, `/healthz`, `/api/public/config`, `/host`, `/metrics` all 200 over HTTPS |
| A full game runs end to end in a browser-equivalent client | Socket connect, room create, join, trivia start, question phase, answer ack |
| 500 players | `docs/LOAD-REPORT.md` |
| Survives Redis loss, host refresh, restart | `docs/RELIABILITY.md` |

---

## 7. Troubleshooting

| Symptom | Likely cause | Check |
| --- | --- | --- |
| Boot exits with a validation error | A required env var is missing or malformed | The error names the field |
| Boot exits at the migration step | A migration is broken, or the DB is unreachable | `docker compose logs postgres`; run the migration by hand |
| Everything 200 locally, nothing loads publicly | `PUBLIC_WEB_URL` / `CORS_ORIGINS` do not match the URL people use | The browser console shows a CORS refusal naming both origins |
| QR codes point at the wrong host | `PUBLIC_WEB_URL` | It is baked into join links at request time, not build time, so a restart fixes it |
| WebSocket connects then immediately closes | A proxy is not passing the upgrade | nginx needs `proxy_set_header Upgrade $http_upgrade` and `Connection "upgrade"` |
| `party_redis_healthy 0` but games work | Expected: the server degrades rather than fails | `docs/RELIABILITY.md` |
| A room says it is full at 500 | The cap counts the host's seat | `MAX_PLAYERS_PER_ROOM_DEFAULT` |
| Guests on one wifi are refused | Join limiting is per (address, room); a flood is happening | `party_rejections_total{code="RATE_LIMITED"}` |
