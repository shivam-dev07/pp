# PROGRESS

> Maintained by the build harness. Status values: `todo / doing / done / blocked`.
> **Next action** is always at the top of the phase table's first `doing` row.

Last updated: 2026-11-28 (P1 complete)

## Phase overview

| Phase | Title | Status |
|---|---|---|
| P0 | Monorepo scaffold and tooling | **done** |
| P1 | Protocol package and realtime core | **done** |
| P2 | Design system and UI foundation | todo |
| P3 | Host and controller shells | todo |
| P4 | Game 1: Trivia Blitz | todo |
| P5 | Game 2: Bluff | todo |
| P6 | Game 3: Survey Showdown | todo |
| P7 | Game 4: Draw & Guess | todo |
| P8 | Game 5: Guess the Colleague | todo |
| P9 | Backend API, multi-tenancy, admin dashboard | todo |
| P10 | Robustness and observability pass | todo |
| P11 | Security hardening | todo |
| P12 | Testing suite consolidation and load tooling | todo |
| P13 | Deployment and delivery | todo |
| P14 | Karaoke (gated — awaiting client license confirmation) | blocked |

**Next action:** start P2 — design system and UI foundation (`/styleguide`, tokens, EN + HI i18n), using the `ui-ux-pro-max` skill to choose palette/type/pairing.

## P0 — Monorepo scaffold and tooling — done

- [x] pnpm workspaces + turbo monorepo matching Section 2 layout
- [x] Strict TS base configs in `packages/config` (`base`, `library`, `react`)
- [x] ESLint 9 flat config (typescript-eslint strict + stylistic, import ordering), Prettier, husky + lint-staged, `.editorconfig`
- [x] `packages/protocol` (Zod schemas, envelope, error codes, names, RNG) — builds and tested
- [x] `packages/game-engine` (GameModule contract, ranking, text/match helpers) — builds and tested
- [x] `packages/ui` (class helper + Tailwind preset stub; design system lands in P2)
- [x] `apps/server`: Fastify boots, `/healthz`, `/readyz`, `/metrics`, `/api/public/config`, Zod env validation, pino with redaction
- [x] `apps/web`: Vite + React 18 + Tailwind, routes `/`, `/host`, `/play`, `/admin`
- [x] `infra/`: docker-compose (postgres, redis, server, web), Dockerfiles, nginx config, `.env.example`
- [x] GitHub Actions CI: install → format check → typecheck → lint → test → build → audit
- [x] `RUNBOOK.md`

### Acceptance evidence (P0)

| Check | Result |
|---|---|
| `pnpm install` | clean (build approvals pinned in `pnpm-workspace.yaml`) |
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass — 24 tests (protocol 14, game-engine 4, server 4, ui 2) |
| `pnpm build` | 5/5 tasks pass; web bundle 163.55 kB / **53.31 kB gzip** (budget 180 kB) |
| Server boot | `GET /healthz` → 200, `/readyz` → 200, `/metrics` → 200, `/api/public/config` → 200 |
| `docker compose up` | **not run locally — Docker is not installed on this machine.** Compose file, Dockerfiles and nginx config are written and syntactically reviewed; must be verified on a host with Docker (see DECISIONS D-006). |

## P1 — Protocol package and realtime core — done

### Protocol (`packages/protocol`)

- [x] Versioned envelope `{ v, opId?, t, payload }`; `PROTOCOL_VERSION = 1`
- [x] Client→server intents: `room.create/join/leave/lock`, `player.kick/mute/ban`, `ping`, `state.requestSnapshot`, `game.intent`, `game.facilitator`
- [x] Server→client: `pong`, `state.snapshot`, `state.delta`, `room.restore`, `game.event`, `error`, plus `ack`
- [x] `parseClientMessage` returns a typed `ParseResult` with `VERSION_UNSUPPORTED`, `INVALID_PAYLOAD`, `MALFORMED_FRAME`
- [x] Name hardening: Unicode letters/marks/digits allow-list, control + bidi characters stripped, `nameKey` folding (Devanagari-safe)
- [x] `applyPatch`/`applyPatches` dotted-path engine (no prototype writes; uses `Reflect.deleteProperty`)
- [x] Seeded RNG (mulberry32) shared by engine and tests

### Realtime core (`apps/server`)

- [x] `rooms/room-manager.ts` — authoritative room table: create/join/leave, seat allocation, unique names, facilitator PIN, capacity, lock, idle/ended TTL sweeper, host reclaim + grace window, kick/ban/unban/mute, versioned state, snapshot (de)serialisation
- [x] `rooms/tokens.ts` — HMAC-SHA256 session tokens (`r/p/s/ro/iat/exp/j`), timing-safe compare, explicit `malformed|bad_signature|expired|invalid_claims`
- [x] `rooms/codes.ts` — CSPRNG codes from the 32-char unambiguous alphabet, collision retry
- [x] `rooms/snapshot-store.ts` — Redis store + in-memory fallback with identical semantics
- [x] `rooms/snapshot-service.ts` — batched flush of dirty rooms, restore on boot, ended-room pruning, deleted-room pruning
- [x] `realtime/gateway.ts` — Socket.IO: origin allow-list, `maxHttpBufferSize`, per-socket intent limiter, per-IP join limiter, `opId` dedupe, `ping`/`pong` RTT, snapshot vs delta broadcast, per-role views
- [x] `realtime/rtt.ts` — EWMA (α 0.2) with outlier clamp, half-RTT `effectiveTs`
- [x] `realtime/dedupe.ts` — per-seat bounded store (256)
- [x] `realtime/rate-limit.ts` — token buckets, LRU-bounded key map
- [x] `realtime/views.ts` — role-filtered projections; players never receive the facilitator PIN
- [x] `app.ts` — manager/gateway/snapshot wiring, degraded-Redis fallback, graceful shutdown with final flush, `GET /api/rooms/:code`
- [x] Per-instance Prometheus registry (multiple app instances no longer collide)

### Acceptance evidence (P1)

| Check | Result |
|---|---|
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass — **90 tests** (protocol 19, game-engine 4, ui 2, server 65) |
| `pnpm build` | 5/5 tasks pass |
| `pnpm format:check` | clean |
| Live server (`node dist/index.js`) | `/healthz`, `/readyz`, `/metrics`, `/api/public/config` all 200; no stderr |
| `node test/live-smoke.mjs` against the built server | **15/15 checks pass** — create, join, PIN hidden from players, refresh-resume, kick + fatal error, kicked seat refuses resume, lock, locked-room refusal, malformed intent rejected |
| 200 concurrent clients in one room | all seated (`members.size === 201`) and all snapshots delivered, well under the 5 s guard |
| 200 malformed frames | server stays responsive, every frame counted as a rejection |
| Cross-room isolation | no room's state or code ever appears in another room's frames; foreign tokens cannot resume seats; PINs differ |
| Snapshot restart | rooms restored after a fresh manager boots; ended rooms pruned; expired rooms deleted from the store |

## Known follow-ups carried into later phases

- P2: replace the Tailwind preset stub with the generated design system; add `/styleguide`; EN + HI i18n.
- P3: PWA plugin + offline shell; typed socket service in the web app (reconnect/queue logic mirrors `test/harness.ts`).
- P4–P8: `onGameIntent`/`onGameFacilitator` hooks in the gateway are wired but no game runner is attached yet.
- P9: Postgres/Redis become required; `/readyz` should probe them rather than trusting the store's last known state.
- P11: review the `socket.io` polling upgrade path and add per-room subscribe limits.
- P12: Playwright E2E project; formal k6/artillery load profile (the 200-client Vitest case is a sanity check, not a load test).
- `docker compose up` remains unverified on this machine (no Docker) — see DECISIONS D-006.
