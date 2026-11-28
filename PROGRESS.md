# PROGRESS

> Maintained by the build harness. Status values: `todo / doing / done / blocked`.
> **Next action** is always at the top of the phase table's first `doing` row.

Last updated: 2026-11-28 (P0 complete)

## Phase overview

| Phase | Title | Status |
|---|---|---|
| P0 | Monorepo scaffold and tooling | **done** |
| P1 | Protocol package and realtime core | todo |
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

**Next action:** start P1 — realtime core (rooms, join, reconnect, RTT, snapshots, dedupe).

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

## Known follow-ups carried into later phases

- P2: replace the Tailwind preset stub with the generated design system; add `/styleguide`.
- P3: PWA plugin + offline shell; typed socket service.
- P9: Postgres/Redis become required; `/readyz` currently reports ready without probing dependencies.
- P12: Playwright E2E project.
