# RUNBOOK

How to install, run, test, build and deploy the party platform. Kept accurate as phases land.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | ≥ 20 (22 LTS recommended) | CI uses 22 |
| pnpm | 12.4.1 | `corepack enable` then `corepack prepare pnpm@12.4.1 --activate` |
| Docker + Compose | any recent | optional locally; required for the full stack |
| Postgres / Redis | 16 / 7 | only needed from P9 onward (or use compose) |

## Install

```bash
corepack enable
pnpm install            # build approvals are pinned in pnpm-workspace.yaml
cp .env.example .env    # server reads .env via dotenv
```

## Run (development)

```bash
pnpm dev                # turbo: server (tsx watch, :3001) + web (vite, :5173) in parallel
```

Or separately:

```bash
pnpm --filter @party/server dev      # API + realtime on http://localhost:3001
pnpm --filter @party/web dev         # SPA on http://localhost:5173 (proxies /api and /socket.io)
```

Useful endpoints: `GET /healthz`, `GET /readyz` (503 until ready), `GET /metrics`,
`GET /api/public/config`.

### Full stack with Docker

```bash
docker compose -f infra/docker-compose.yml up --build
# web       http://localhost:8080
# server    http://localhost:3001/healthz
# postgres  localhost:5432 (party/party), redis localhost:6379
```

> Status: compose is authored but **not yet verified on a Docker-capable host** (see DECISIONS D-006).

## Test

```bash
pnpm test                       # all workspaces (vitest; game-engine runs with coverage)
pnpm --filter @party/protocol test
pnpm --filter @party/game-engine test
pnpm --filter @party/server test
```

Quality gates used by CI and expected before every commit:

```bash
pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

## Build

```bash
pnpm build          # packages emit to dist/, web emits apps/web/dist
pnpm --filter @party/server start     # run compiled server
```

## Configuration

All server configuration is validated with Zod at boot (`apps/server/src/config/env.ts`) and the
process exits on invalid input. See `.env.example` for the full list. Notable limits:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | 3001 / 0.0.0.0 | HTTP + Socket.IO bind |
| `CORS_ORIGINS` | localhost:5173 | comma-separated allow-list for CORS and socket origins |
| `ROOM_MAX_PLAYERS` | 500 | per-room player cap |
| `ROOM_IDLE_TTL_SECONDS` | 10800 | idle room cleanup |
| `ROOM_ENDED_TTL_SECONDS` | 1800 | retention after a room ends |
| `HOST_RECLAIM_GRACE_SECONDS` | 60 | host reconnect window |
| `SESSION_TOKEN_TTL_HOURS` | 12 | player seat token lifetime |
| `RATE_LIMIT_INTENTS_PER_SECOND` | 20 | per-socket intent budget |
| `RATE_LIMIT_JOINS_PER_MINUTE` | 30 | per-IP join budget |
| `MAX_MESSAGE_BYTES` | 16384 | inbound frame cap |
| `PURGE_COLLEAGUE_DAYS` | 7 | retention for colleague submissions |
| `JWT_SECRET` | — | 32+ chars; required in production |

## Repository layout

```
apps/server      Fastify + Socket.IO + REST
apps/web         React SPA (/host, /play, /admin)
packages/protocol      Zod schemas, envelope, error codes (shared)
packages/game-engine   pure game modules (no I/O)
packages/ui            design-system components + Tailwind preset
packages/config        shared tsconfig / eslint presets
infra/           compose, Dockerfiles, nginx
scripts/         bots, seeds, load tests
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ERR_PNPM_IGNORED_BUILDS` | Approve the named package in `pnpm-workspace.yaml` → `allowBuilds`. Never use `--ignore-scripts`. |
| `eslint: file was not found by the project service` | The file is outside the package's `tsconfig.json`. Add it to `include` (test files are already included; keep `rootDir: "."`). |
| `/readyz` returns 503 | Server is still probing dependencies; readiness flips after boot completes. |
| Port in use | Set `PORT` / `SERVER_PORT` / `WEB_PORT` in `.env`. |

## Commit hygiene

Pre-commit runs `lint-staged` (Prettier + ESLint on changed files). Keep commits small and
single-concern; update `PROGRESS.md` at the end of every phase.
