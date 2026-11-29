# PROGRESS

> Maintained by the build harness. Status values: `todo / doing / done / blocked`.
> **Next action** is always at the top of the phase table's first `doing` row.

Last updated: 2026-11-29 (P13 complete: Docker Compose built and run on the deployed host, a full 30-player game played through nginx)

## Phase overview

| Phase | Title | Status |
|---|---|---|
| P0 | Monorepo scaffold and tooling | **done** |
| P1 | Protocol package and realtime core | **done** |
| P2 | Design system and UI foundation | **done** |
| P3 | Host and controller shells | **done** |
| P4 | Game 1: Trivia Blitz | **done** |
| P5 | Game 2: Bluff | **done** |
| P6 | Game 3: Survey Showdown | **done** |
| P7 | Game 4: Draw & Guess | **done** |
| P8 | Game 5: Guess the Colleague | **done** |
| P9 | Backend API, multi-tenancy, admin dashboard | **done** |
| P10 | Robustness and observability pass | **done** |
| P11 | Security hardening | **done** |
| P12 | Testing suite consolidation and load tooling | **done** |
| P13 | Deployment and delivery | **done** |
| P14 | Karaoke (gated — awaiting client license confirmation) | blocked |

**Next action:** P11 — security hardening. P10 made failure visible and survivable; P11 must make abuse expensive. The concrete work: a `docs/SECURITY.md` threat model, per-route rate limits reviewed against the now-configurable budgets (D-097), CSP and security headers on the web app behind the nginx config in `infra/`, dependency audit in CI, session/token lifetimes re-checked end to end, and a hostile-input pass over every socket intent and HTTP body. Start by reading D-079 to D-082 (auth) and D-085 (cross-tenant 404s) so the existing guarantees are not regressed.

## P12 — Testing consolidation — done

- [x] **Load tooling** — `scripts/load.mjs`, 100/300/500 players with four personas (fast, slow, flaky,
      malicious) allocated deterministically so a run reproduces. Latency per percentile from the client,
      alongside the server's own event-loop lag from `/metrics`.
- [x] **Measured on the deployed host** — 100/300/500 all pass with **zero errors and zero drops**; 500
      players at trivia p99 **366 ms**. Recorded in `docs/LOAD-REPORT.md` with the single-host ceiling
      stated plainly.
- [x] **Testing documentation** — `docs/TESTING.md`: the layer inventory, what each layer has actually
      caught (ten defects, each named), why there is no coverage-percentage gate, the device matrix, and
      the known gaps.
- [x] **Fixed a dead script** — `test:load` was claimed twice; JSON silently keeps the last duplicate, so
      the P10 ramp script had been unreachable. Renamed to `test:load:ramp`.

### What the load tool found while being written

Three things, none of them server defects, all of which would have made the numbers meaningless: a game
starts in `intro` (skipping the facilitator's `start` made every answer a PHASE_MISMATCH); `game.facilitator`
takes `{ cmd }`, not `{ type }`; and the room cap counts the host's seat, so "500 players" is 499 guests.

---

## P13 — Deployment — done

- [x] **Docker Compose verified, not just written** — both images built on the deployed host, all four
      containers healthy, and a **full 30-player trivia game played through nginx**: 150 answers, reveal
      secrecy, the score formula recomputed independently, final ordering. All passed.
- [x] **`docs/DEPLOYMENT.md`** — the two deployment paths (Compose, and the Node gateway the live site
      uses), the full environment matrix with per-environment values, migrations and the honest answer on
      rollback, backup and restore, shutdown, and a troubleshooting table.
- [x] **Seed guard** — `scripts/seed-demo.mjs` now refuses to run with `NODE_ENV=production` unless
      `ALLOW_PRODUCTION_SEED=1` is set. It creates accounts with a known password; the damage would be
      silent and permanent.

### Documentation written against the code, and corrected when it was not

Four claims in the first draft of `docs/DEPLOYMENT.md` did not survive reading the code: there is **no
advisory lock** on migrations (single-process deployment only), the web container waits for the server to
*start* rather than to be healthy, there is **no `.env.example`** in the repository, and the seed script had
**no** production guard — which was then added rather than the sentence kept.

## P11 — Security hardening — done

- [x] **XSS corpus** — scripts/xss.mjs, **20 checks**. 15 payloads through the player-name and host-name paths; every one refused with a protocol code or stored as data, none silently dropped. Plus a scan proving pps/web/src has no dangerouslySetInnerHTML, innerHTML or eval.
- [x] **Security headers** — strict CSP (no inline scripts, no eval, object-src 'none', rame-ancestors 'self'), nosniff, referrer and permissions policies, served by scripts/serve.mjs and the nginx config; verified on the live URL.
- [x] **Threat model and control inventory** — docs/SECURITY.md: transport, headers, auth, input handling, abuse limits, privacy, dependencies, and a residual-risk list ordered by importance.
- [x] **Live deployment** — the product runs on a real host behind HTTPS, which is where the P10 numbers were finally shown at scale.

### Bugs found and fixed while building P11

1. **A rejected frame carried no opId.** handleFrame validated first and read the opId from the parsed result, which does not exist when validation fails. The client got an error frame it could not match to a pending intent, its promise never settled, and the UI spun forever on a name that was merely too long. Now lifted off the raw frame before validation.
2. **displayNameSchema was never called on the join path.** 
oom-manager checked only a minimum length, so the 20-character cap and the allowed character set — both defined in P1 — never applied. A 25-character script tag was accepted as a player name. Join and room creation now go through alidateDisplayName.

### Deliberate gaps, recorded rather than hidden

- **No data-retention enforcement.** Colleague submissions accumulate indefinitely. This is the largest open item in docs/SECURITY.md, because those are facts about real people.
- **No HSTS** (would break local development until the deploy is genuinely TLS-only), **no pnpm audit/SBOM/Renovate** (there is no CI to run them in until P12), **no CAPTCHA adapter** (the rate limits bound the damage, and a CAPTCHA on a party join screen is worse than the abuse it prevents), **no admin MFA**.

### Measured on the deployed host

| Check | Result |
|---|---|
| pnpm test:chaos | **29/29** — 200 players return in **119 ms**, loop lag **27 ms** |
| 300-bot soak, 8 min | lag p99 **8–37 ms** throughout, 300 sockets steady, rooms plateaued |
| Both, on the laptop | chaos 28/29, lag 160–625 ms — the difference was the load generator sharing the machine |

## P10 — Robustness and observability pass — done

Goal: make failure boring. Every scenario below is a script that runs, not a claim.

- [x] **Event-loop lag sampler** — `apps/server/src/lib/event-loop-lag.ts`, **8 tests**. A self-re-arming timer, because `monitorEventLoopDelay` coalesces missed firings and reported a deliberately blocked 120 ms loop as a max of 16.1 ms (D-094).
- [x] **Metrics wired and honest** — lag now published at scrape time from the rolling window; the previously dead `eventLoopLag`, `dbHealthy` and `outboundDropped` gauges are live; rooms/sockets/players read at scrape time rather than from a 30 s timer that reported zero (D-098).
- [x] **Backpressure** — `realtime/outbound-sender.ts`, **8 tests**. A per-socket high-water mark; room-state frames are replaced rather than queued, discrete frames are never dropped (D-095). New counters `party_outbound_coalesced_total` / `party_outbound_dropped_total`.
- [x] **Graceful degradation, database** — `admin/retry-queue.ts`, **9 tests**, plus `test/results-recorder-degradation.test.ts`, **3 tests**. A finished game's write is queued in memory with exponential backoff and drains when Postgres returns; the queue is capped and logs at error level if it must drop.
- [x] **Graceful degradation, Redis** — `/api/public/config` reports `degraded`, the host screen polls it every 30 s and shows a warning strip (`net/server-status.ts`, `components/degradation-notice.tsx`, **3 tests**).
- [x] **Error boundaries and error reporting** — `components/error-boundary.tsx` wraps every route with recovery actions (try again / reload / home); `lib/error-reporting.ts` is a pluggable hook, **off by default**, that never transmits route query strings or hashes, **8 tests**.
- [x] **Chaos suite** — `pnpm test:chaos` (`scripts/chaos.mjs`), **29/29 checks**: drop/reconnect mid-game, 200-player storm, 800 ms/10 % loss on 30 % of bots, host refresh mid-question, Redis outage and recovery, server kill and restart. Process-level handlers fail the run on any unhandled rejection or uncaught exception.
- [x] **Soak suite** — `pnpm test:soak` (`scripts/soak.mjs`), **9/9 checks**. Spawns the server as a child process so lag is measured on the server alone (D-103); cycles every config-driven game; shortens room TTLs so cleanup is exercised rather than deferred (D-104).
- [x] **Correlation ids** — every socket mints a correlationId at handshake, copied onto connect, disconnect and thrown-intent logs; HTTP responses echo x-request-id (D-105). Verified live: the same id appears on both the connect and disconnect line for one socket.
- [x] **Grafana dashboard** — `infra/grafana/dashboard.json`, 20 panels covering every metric the phase lists.
- [x] **Config hardening** — every limit is an environment variable with a documented default; `ROOM_CLEANUP_INTERVAL_SECONDS`, `RATE_LIMIT_ROOMS_PER_MINUTE` and `RATE_LIMIT_GAME_STARTS_PER_MINUTE` were hard-coded and are now configurable. All defaults are tabulated in `RUNBOOK.md`.
- [x] **Evidence** — `docs/RELIABILITY.md`: expected behaviour per failure mode, both suites' output, the metric list, the defects found, and the limits of the evidence.

| Check | Result |
|---|---|
| `pnpm verify` | green (format, typecheck, lint, tokens, test, build) |
| Server tests | **580** (was 552 at the end of P9) |
| Engine coverage | statements **99.67 %**, branches **95.17 %** (gate: 95/95) |
| `pnpm test:chaos` | **29/29** |
| `pnpm test:soak` | **9/9** (120 bots, 4 min: 20,203 games, lag p99 26 ms, heap floor +6 MB, 0 errors) |
| Soak at 300 bots, 28 min | heap floor **flat**, sockets **no leak**, but lag p99 **28–625 ms** — above the 100 ms criterion on this 4-core laptop because the 300-bot load generator shares the machine and burns 704 s of CPU against the server's 930 s. Stated as a limitation, not explained away. |

### Bugs found and fixed while building P10

Six production defects and one usability defect. The value of the phase is this list, not the green ticks.

1. **`app.close()` hung whenever any client was connected.** Fastify waits for open connections to drain and a live WebSocket never drains, so `docker stop` mid-event would have waited out the grace period and then been killed, losing whatever shutdown wanted to flush. Fixed from a `preClose` hook (D-096). An `onClose` hook is *not* sufficient — measured, Fastify has already begun waiting by then.
2. **Join rate limit keyed on IP alone, at 30/min.** The 31st guest behind one venue NAT was rejected. Every real party is one NAT. Now keyed per (IP, room) at 600/min, with room creation and game starts on their own budgets (D-097).
3. **Three metrics read zero forever.** `party_rooms_active`, `party_sockets_active` and `party_players_connected` were written by a 30 s timer, or never written at all, so the dashboard showed 0 rooms and 0 players while 201 sockets were connected (D-098).
4. **A mass disconnect stalled the event loop for 2.5 s.** Each socket's disconnect handler broadcast the full room state synchronously; 200 simultaneous drops meant 200 full-roster broadcasts in one tick, which every connected player experienced as a freeze. Coalesced per tick, the stall fell to 42 ms (D-099).
5. **Every join projected the room twice** — once for the snapshot, once again to seed the delta baseline. That doubled join cost and was the dominant remaining cost of a 200-player return (163 ms peak) (D-100).
6. **Survey Showdown had no `endGame`.** A host ending a Survey game was told the command was unavailable and the room stayed locked in `in_game` — no other game could ever be started in it. Found only because the soak cycles every game through one room (D-101).
7. **A rejected game config returned `INVALID_GAME_CONFIG` with no reason**, making it impossible to diagnose from outside. The runner's message is now included (D-102).

### Deliberate limitations, carried forward

- **No Docker, no Postgres, no Redis in this environment** (D-006). The Redis and database chaos scenarios use in-process fakes that fail and recover on demand. They prove the server's behaviour under those failures, not the drivers' behaviour under a real network partition.
- **The retry queue is in memory.** If the process dies with results queued, they are lost. Capped and logged at error level when it drops; a durable outbox is the correct long-term answer and is not built.
- **Only `finish` writes are queued**, not `start` — a start may need a row that does not exist yet, so queueing it risks a foreign-key failure on drain.
- **The 300-bot lag criterion is unproven on this hardware.** Demonstrated at 120 bots (p99 26 ms). Confirming 300 needs the load generator on a separate machine; P12's k6/artillery work is the natural place.
- **The 500-seat lobby join storm is still ~60 s** in absolute terms. It is bounded, and no longer quadratic in broadcasts, but a faster path would batch lobby rosters.
- **Guess the Colleague is excluded from the soak cycle** by design — it refuses host-supplied rosters, and its E2E suite covers the approval path.
- Carried over from P9: PGlite stands in for Postgres; the colleague roster cache is per-process; photos live in an in-process `WeakMap`; logo upload is still a URL field; live session monitoring with a kick action is still not built; there is no web component-test harness (DOM logic is tested by stubbing `window`).

## P9 — Backend API, multi-tenancy and admin dashboard — done

Planned order (each step verified before the next):

- [x] Database layer — `apps/server/src/db/db.ts`, `schema.ts`, **18 tests**. A narrow `Db` interface (`query`, `exec`, `transaction`) with PGlite behind it (D-075), numbered migrations applied in order and recorded, branded `TenantId` (D-076). Eleven tables: tenants, users, refresh tokens, password resets, branding, events, audit log, content packs and items, game sessions and results.
- [x] Tenancy and users — `db/tenants.ts`, `db/users.ts`, **50 tests**. Every read and write takes the tenant as an argument and puts it in the `where` clause; there is deliberately no unscoped accessor to reach for by accident.
- [x] Auth — `auth/crypto.ts`, `auth/service.ts`, `auth/reset.ts`, **54 tests**. Argon2id, opaque refresh tokens stored hashed and rotated on use with reuse revoking the whole family (D-078), login failures indistinguishable in body *and* timing (D-079), lockout after 5 failures doubling to 15 minutes (D-080), stateless 15-minute access tokens carrying the tenant as a claim (D-081), refresh in an httpOnly cookie scoped to `/api/auth` (D-082), single-use password resets that expire in an hour.
- [x] Events and content — `db/events.ts`, `db/packs.ts`, `db/pack-items.ts`, `db/pack-csv.ts`, `admin/game-config.ts`, **41 + 12 tests**. Per-game Zod schemas for pack items, CSV import/export with BOM, CRLF, doubled quotes and embedded newlines, and event validation derived from the game engine's own config schemas rather than a copy of them.
- [x] Results — `db/results.ts`, `admin/results-recorder.ts`, **19 + 6 + 1 tests**, wired into `GameSession`. Sessions and results persist as games start and finish; `finishSession` is idempotent, and a recording failure never breaks a game in progress.
- [x] Admin API — `admin/routes.ts`, `admin/schemas.ts`, `admin/auth-guard.ts`, **38 + 23 + 1 tests**. 33 documented routes across auth, branding, events, game catalogue, packs, results and exports, mounted in `buildApp` only when a database is configured.
- [x] Generated OpenAPI — 33 paths built from the routes themselves, served at `/api/openapi.json`.
- [x] Admin dashboard — `apps/web/src/admin/`, six screens. Dense data-grid layout (D-084): sign-in, event list, event wizard with live per-field validation and reorderable running order, content editor with CSV paste or file import and per-item error indices, results with participation, leaderboard, session drill-down and CSV export, branding with a live WCAG 2.1 contrast checker.
- [x] Demo seed — `pnpm seed:demo` (`scripts/seed-demo.mjs`). "Acme Corp" with an owner and a facilitator, four packs built from the same JSON the games were developed against (215 items), and three events in three states.
- [x] Acceptance, API half — `pnpm test:admin` (`scripts/e2e-admin.mjs`), **25/25 checks** against a real server and real Socket.IO clients.
- [x] Acceptance, browser half — `pnpm test:admin:ui` (`scripts/screenshot-admin.mjs`), **21/21 checks**: signs in through the real form, walks every screen, screenshots each, audits accessibility.

| Check | Result |
|---|---|
| `pnpm verify` | green (format, typecheck, lint, tokens, test, build) |
| Server tests | **552** in 26 files (was 324 at the end of P8) |
| Engine coverage | statements **99.67 %**, branches **95.17 %** (gate: 95/95) — unchanged by P9 |
| `pnpm test:admin` | **25/25** |
| `pnpm test:admin:ui` | **21/21** |
| Web build | admin screens split into separate 1.8ââ‚¬â€œ7.8 kB lazy chunks |
| Per-game acceptance | all five still green (no regression) |

### Bugs found and fixed while building P9

1. **`@fastify/jwt` was a dependency that was never registered.** Every admin login passed in the test fixture — which registered it itself — and would have thrown `app.jwt is not a function` in the real server. The `noEmit` tsconfig did not catch it either; only the emit build did. Found by generating the OpenAPI document from the real app.
2. **Existence oracle across the tenant boundary.** `GET /api/admin/sessions/:id/results` answered `200 {"results":[]}` for another tenant's session. No rows leaked — the query is tenant-scoped — but answering differently from a nonexistent id confirms the session exists somewhere. Now a tenant-scoped `findSession` runs first and both cases answer an identical 404. The P9 test had asserted the leaky behaviour as correct; it now asserts 404 and byte-identical bodies.
3. **`participationStats` multiplied its player count.** Averaging `player_count` over a left join to results counted each session once per result row (1.7 players instead of 1.5). Fixed by aggregating results in a subquery and joining it once.
4. **Concurrent transactions all failed.** `db.transaction` used an `inTransaction` flag, so the second of two concurrent transactions threw "nested transactions are not supported". Replaced with a promise queue (D-077).
5. **Event creation broke for settings-only games.** `bluffConfigSchema` requires inline `prompts`, so an event configuring bluff's rules alone failed validation. Fixed with a partial schema for the event path and an explicit `contentOnly()` merge.
6. **`passwordSchema` rejected any password containing "password"** — including "a much better password". Changed to a whole-string comparison against the weak list.
7. **The accessibility audit called every labelled field unnamed.** It took an input's `textContent` as its accessible name, which is the empty string for an input, so the fallback never ran. Labels were correctly associated all along; the audit now resolves names the way a screen reader does.
8. **PGlite does not create its parent directory**, so the seed script failed on a first run in a fresh checkout.
9. The test for the lifetime leaderboard expected 2 wins where 3 was correct — the test was wrong, the code right.

### Deliberate limitations, carried forward

- **No Docker in this environment** (D-006), so PGlite stands in for Postgres and there is no Redis under test. Docker Compose is unverified; the P13 deployment work has to prove it where Docker exists.
- The PGlite `Db` is single-process and serialises writes through one client. P13 replaces it with a `pg` pool behind the same interface; the interface is already narrow enough that this is a swap, not a rewrite.
- The approved-roster cache for Guess the Colleague is still per-process.
- The 500-seat lobby join storm still takes ~62 s. Burst admission remains the next scalability step.
- **No component-test harness for the web.** The admin screens are covered by typecheck, lint, the 25 server-side acceptance checks and a 21-check browser walkthrough — not by unit tests. Stated plainly because a screenshot walkthrough is not the same thing as a test suite.
- Logo upload is a URL field; the file input the phase describes is not implemented. `@fastify/multipart` is not installed and image storage was out of scope for the database work.
- Live session monitoring with a kick action is not built. The results screens show sessions and drill into finished ones; an in-progress monitor needs the admin API to read live room state, which is a P10 concern.

## P8 — Game 5: Guess the Colleague — done

Planned order (each step verified before the next):

- [x] Config, fact/name normalisation and scoring curve — `packages/game-engine/src/colleague/config.ts`. Facts 1ââ‚¬â€œ3 per person, names unique (two colleagues called Priya make a four-way question unanswerable), `pointsForFact` falls linearly from `basePoints` to `floorPoints` as more clues are shown.
- [x] Option building with distractors — `src/colleague/options.ts`. Four options, the subject never a distractor of themselves, padded from a generic pool when the event has fewer than four colleagues, order shuffled per round.
- [x] `colleague` module: `intro ââ€ â€™ reveal ââ€ â€™ answer ââ€ â€™ result ââ€ â€™ finished`, clues revealed one at a time, points scaled by how few clues you needed — `src/colleague/module.ts`, **62 + 63 tests**
- [x] Submission store — `apps/server/src/colleague/submission-store.ts`, **69 tests** run against *both* the memory and the file implementation. Every read and write is scoped by tenant + event; there is deliberately no unscoped `getById`.
- [x] Submission tokens — `apps/server/src/colleague/tokens.ts`. Stored as SHA-256, never in plaintext; verified hash-first and then against the scope, so a probe from another tenant is indistinguishable from an unknown token.
- [x] Image pipeline — `apps/server/src/colleague/image.ts`, **43 tests**. Type decided by magic bytes only, baseline JPEG and PNG decoded in-process, downscaled to 1024 px, **re-encoded from scratch** so EXIF/GPS/XMP (including embedded thumbnails) cannot survive. Progressive JPEGs and raw PNG/WebP uploads are refused rather than half-supported.
- [x] REST routes — `POST /api/rooms/:code/colleague/link`, `GET|POST /api/submit/:token`, the host review queue, approve/remove, and `GET /api/colleague/photo/*`, **47 security tests**
- [x] Server adapter with an approved-roster cache — `apps/server/src/games/adapters/colleague.ts`, **14 tests**. `entries` is always overwritten from the store, so a host frame cannot seed its own questions; consent is re-asserted rather than trusted from the row.
- [x] Three UIs: `/submit/:token` (consent gates the file input itself), the host projector board, the four-button controller, plus the host review panel
- [x] `pnpm test:colleague` — `scripts/e2e-colleague.mjs`, **52/52 checks**, 8 submissions then a real 10-seat game

| Check | Result |
|---|---|
| `pnpm verify` | green (format, typecheck, lint, tokens, test, build) |
| Test totals | engine **843**, server **324**, web 17, ui 22, protocol 19 — **1 225** |
| Engine coverage | statements **99.67 %**, branches **95.17 %**, functions 99.41 % (gate: 95/95) |
| `pnpm test:colleague` | **52/52** |
| `pnpm test:draw` | 31/31 (no regression) |
| `pnpm test:e2e` | 12/12 (no regression) |

### Bugs found and fixed while building P8

1. **Nothing ever advanced a round.** The module stops at `result` and answers the generic `skip` with `USE_NEXT_ROUND` because the server is meant to deal the next question — but nothing did. The game stalled after round one with every unit test green; only the E2E caught it. Fixed by pre-dealing all rounds' option orders at `init`, so opening the next round needs no randomness, plus a `nextRound` override action.
2. **The finished game had no board.** Neither view sent standings, so the projector would have ended on a blank screen. Both now carry `leaderboard`, populated only in `finished` — a mid-game board would reveal how many players still had to answer.
3. `colleagueConfigSchema` built with `.and()` silently rejected `entries`, because Zod's `.and()` does not merge a `.strict()` object's key scope.
4. The image decoder indexed its cosine table with a non-null assertion, which the lint config forbids outside tests; replaced with `?? 0` and a comment on why the index is bounded.
5. The host review panel rendered photos with a bare `<img src>` — which cannot send the `x-session-token` header the endpoint requires. Now fetched with headers and rendered from an object URL, so the token never appears in a URL.
6. `navigator.clipboard` is typed non-optional but is absent on insecure origins, so the copy is wrapped in `catch`, with a comment saying why the type lies.
7. The E2E fixture's own EXIF is asserted present *before* asserting the served bytes have none — otherwise the privacy check would pass on a fixture that never had metadata.

### Deliberate limitations, carried forward

- The approved-roster cache is per-process: a submission approved by *another* server instance is not visible until this one refreshes. This is the exact boundary P9's database work was meant to remove; it remains, because the colleague store still uses its own JSON/memory implementation.
- Photos are held in an in-process `WeakMap` keyed by store, with the JSON store holding the metadata. Object storage has not arrived.
- The 500-seat lobby join storm still takes ~62 s; burst admission is the next scalability step and is not addressed here.
- No component-test harness for the web; the three new UIs are covered by typecheck, lint and the E2E's server-side assertions only.
## P7 â€” Game 4: Draw & Guess â€” done

Planned order (each step verified before the next):

- [x] Word normalization, guess judging and hint masking test-first â€” `src/draw/text.ts`, **43 tests**. `normalizeWord` folds NFKD, strips diacritics, lowercases and *removes* hyphens/apostrophes so `ice-cream`, `ice cream` and `icecream` all match. `judgeGuess` returns `correct` / `close` / `wrong` and never `close` when either side is â‰¤ 3 characters.
- [x] Config schema and drawing limits â€” `src/draw/config.ts`. `DRAW_LIMITS` caps strokes (400), total points (40 000), batch points (200), stroke points (4 000) and guesses per round (60); `parseDrawConfig` rejects duplicate words, duplicate ids and repeated hint moments.
- [x] `draw` module: `choosing â†’ drawing â†’ reveal â†’ score â†’ finished`, rotating drawers, 3-word choice, hint letters at 40 % and 70 %, speed-weighted guesser points, drawer points per solver, private "so close" feedback â€” `src/draw/module.ts`, **93 tests**
- [x] Seed pack `scripts/seeds/draw.json` â€” 150 words, 3 tiers × 50, generated by `scripts/build-draw-seed.mjs` with self-checks; **11 content tests** including a pack-wide "no two words are one edit apart" collision check
- [x] Server adapter over the existing `GameRunner`, registered in `session.ts` â€” `apps/server/src/games/adapters/draw.ts`, **15 tests**. The host configures the rules; the word pack always comes from the server, so a client cannot rig the drawer.
- [x] Stroke transport â€” `apps/server/src/games/draw/stroke-log.ts`, **16 tests**. Strokes live in a capped append-only log beside the module rather than in game state (D-058); `undo`/`clear` are recorded as tombstones so a replay reproduces the canvas.
- [x] Stroke relay â€” a dedicated `stroke` socket event, separate from `state.snapshot`/`state.delta`, so 20 Hz drawing does not bump the room version or re-send the room
- [x] Shared canvas renderer `packages/ui/src/components/draw-canvas.ts` â€” one smoothing implementation used by both the drawer's phone and the host projector, which is what makes the replay comparison meaningful
- [x] Controller canvas â€” Pointer Events, `touch-action: none`, palm rejection, 50 ms batches, normalized 0..1 coordinates, 8 inks and 3 brush sizes
- [x] Host canvas â€” incremental paint onto an offscreen bitmap with `OffscreenCanvas` where available, history replay on reconnect
- [x] Drawing palette added to the token layer (`--draw-ink-1..8`, `--draw-paper`, light and dark), keeping `check:tokens` green
- [x] Defensive suites â€” 24 further engine tests across `draw-defensive`
- [x] E2E acceptance `scripts/e2e-draw.mjs`, **31 checks** on port 4344: 1 drawer + 15 guessers, word secrecy on the raw wire frames, stroke point-for-point fidelity, relay latency < 300 ms, bandwidth < 20 KB/s, drawer-cannot-guess, private near miss, solve counting, undo/clear replay equality
- [x] Wired into `pnpm test:draw` and `pnpm verify:acceptance`

### P7 results

| Check | Result |
|---|---|
| `pnpm verify` | **pass** (format, typecheck, lint, tokens, 869 unit/integration tests, build) |
| Engine tests | **718 passing**, 23 files |
| Server tests | **151 passed**, 11 files |
| Engine coverage | statements **99.77 %**, branches **95.2 %**, functions 99.31 % (gate: 95/95) |
| `pnpm test:e2e` | 12/12 |
| `pnpm test:trivia` | 18/18 |
| `pnpm test:bluff` | 32/32 |
| `pnpm test:survey` | 25/25 |
| `pnpm test:draw` | **31/31** |
| `check:tokens` | 51 files, no raw hex outside the token layer |

### Bugs found and fixed while building P7

1. `finishRound` re-added every solver's points, which would have double-counted correct answers once the guess itself started paying out.
2. A correct guess was recorded with `verdict: 'wrong'` (copy-paste from the near-miss branch), so a solver was told the opposite of what happened.
3. **Guessers were not paid until the reveal**, so a correct guess showed a score of 0 for the rest of the round. Points are now banked at the moment of the guess.
4. **The host view leaked `solvedNames` while the round was live.** On a projector that names who solved it and therefore which guess was right â€” the exact spoiler the player view avoids. Names now appear only after the round ends; this was caught by the E2E, not by the unit tests.
5. Partial stroke batches were relayed as the whole accumulated path, so a host folding them duplicated points (20 sent, 36 rendered). Live ops now carry only their own batch.
6. The web views unwrapped a `payload.data` envelope that does not exist â€” `GameRunner.viewFor` flattens the module's `data` into the payload. Both draw views would have rendered nothing.
7. `foldsOps` in the host canvas pushed each op as a separate stroke instead of appending to the stroke with the same id, so a multi-batch stroke would have drawn as several disconnected pieces.
8. A debug fallback colour `#111827` was a raw hex outside the token layer; `check:tokens` caught it and it now reads a token.
9. The controller appended finished strokes with an empty point list, so local undo removed no visible ink.
10. A short-word E2E assumption: a one-letter miss on a 3â€“4 character word can never be "close" by design, so the test now makes the drawer pick a word of â‰¥ 5 characters.
11. Inline `import('./x').T` type annotations in `session.ts` violated `consistent-type-imports`; hoisted to top-level imports.
12. `viewFor` returns `GameViewPayload | null`, which the adapter test read without a guard.

## P6 â€” Game 3: Survey Showdown â€” done

Planned order (each step verified before the next):

- [x] Matcher test-first, â‰¥ 60 cases â€” `src/survey/match.ts`, **65 tests** (exact, alias, plural, conservative fuzzy; near-miss rejects; Indian-English romanisations)
- [x] Buzzer arbitration on RTT-compensated server receive time â€” `src/survey/buzzer.ts`, **21 tests** incl. determinism, order-independence and fairness over 30 consecutive ties
- [x] `survey` module: `question â†’ faceoff â†’ play â†’ steal â†’ reveal_all â†’ score`, 3 strikes, steal, round multipliers, rotating captains, teammate suggestions â€” `src/survey/module.ts`, **52 tests**
- [x] Seed pack `scripts/seeds/survey.json` â€” 15 questions, 5 answers each, with aliases; **17 content tests** (score curve, self-matching, alias self-matching, reveal-safety)
- [x] Server adapter over the existing `GameRunner`, registered in `session.ts` â€” `apps/server/src/games/adapters/survey.ts`, **16 tests**; `override: ['acceptAs']` added to the per-game override allow-list
- [x] Defensive/guard suites â€” 71 further engine tests across `survey-defensive` / `survey-coverage` / `survey-guards`
- [x] Host board UI (flip animations, strike overlay, team scores) + controller UI (buzzer, captain input, suggestions) â€” `survey-host.tsx`, `survey-controller.tsx`, wired through `game-stage.tsx`
- [x] E2E: 2 teams × 6 players, a full round including a steal â€” `scripts/e2e-survey.mjs`, **25/25**

### P6 bugs found so far

1. **The buzzer tie-break never rotated.** `decideTie` selected the team with the fewest *losses*, and a
   team that never won also never lost, so it stayed at zero and won every tie forever. Counting tie
   **wins** instead is the correct fairness rule (D-051).
2. **`singularize` truncated short words** â€” `bus â†’ bu`, which would let "Bus" match a "Bu" answer
   through the plural tier. Guarded to words long enough to actually be plurals.
3. **Transpositions were rejected as near-misses** ("chia" for "chai") because the same-first-letter
   guard fired before distance was considered. A same-letter-multiset input is now accepted as a typo.
4. **Numeric answers matched fuzzily** â€” "43" scored "42". Digits are now exact-match only.
5. **Captains did not exist until the first round had begun.** A team with no captain cannot buzz, and
   buzzing is the first thing in the game, so the buzzer was dead on an otherwise valid room.
6. **The game could not be paused when a phase had no deadline.** `pausedAt` doubled as the pause flag
   and the stored deadline, so a null deadline read as "not paused". Replaced with a boolean `paused`
   flag plus `pausedRemainingMs` (D-052).
7. **An emptied team could inherit the board**, stalling a round after every member of the controlling
   team was kicked. Control now goes only to a team that has players.
8. **An emptied team looked like it had a captain** â€” `withCaptains` wrote `''` where it meant "none".
9. **The board was empty until `start`** â€” `init` left `questionId` null, so the host view had no prompt
   the moment a game existed. Round 0 is now dealt in `init`.
10. **Coverage gate fell to 89.7%** when the module landed, then to 94.68%. The guard suites above close
    the real branches; the remaining uncovered arms are `??` fallbacks that cannot be reached through
    the public API.
11. **The winning team never got to guess.** The guess window was computed as *faceoff deadline +
    guessMs*, but the faceoff deadline has already passed at the moment of the press (that is what
    "buzzing just in time" means), so the round jumped straight from `faceoff` to `steal`. The window
    now starts from the compensated press time (D-055). Only the E2E caught this â€” every unit test
    passed a deadline that was comfortably in the future.
12. **The host seat was dealt into the game as a player.** `seatsOf` includes the host, so 12 players +
    1 host became 13 seats split 7/6 instead of 6/6, and trivia had a phantom competitor who never
    answered. The host is a facilitator, not a contestant, and is now excluded when anyone else is in
    the room (D-054).
13. **Every rejected intent was reported as `NOT_ALLOWED`.** A non-captain buzzing and the
    non-controlling team guessing are legal-but-early, not auth failures; collapsing them into the
    permission code meant the UI could not tell a player what to actually do. New `NOT_YOUR_TURN` code
    separates "wait your turn" from "not allowed" (D-056).
14. **Two components each had their own countdown timer.** Trivia's `useRemaining` was local, so survey
    would have been the second copy. Extracted to `apps/web/src/state/use-remaining.ts`.

### P6 results

- Engine: `packages/game-engine/src/survey/{match,buzzer,config,module}.ts` â€” **570 tests / 19 files**
  repo-wide for the engine, coverage **99.7% statements / 95.07% branches / 99.13% functions** (gate is
  95/95, so it passes).
- Server adapter: 16 tests; `override: ['acceptAs']` on the per-game allow-list.
- UI: `survey-host.tsx` (flip board, strike overlay, per-team scores, phase controls) and
  `survey-controller.tsx` (buzzer, captain answer box, teammate suggestions, strikes) â€” both routed
  from `game-stage.tsx`; `survey` added to `PLAYABLE` in `routes/host.tsx`.
- Acceptance: `scripts/e2e-survey.mjs` â€” **25/25**, 2 teams × 6 players, full round with a steal,
  independence of the scorer proved by recomputing points from the shipped pack.
- `pnpm verify` green (format, typecheck, lint, tokens, tests, build).

## P5 â€” Game 2: Bluff â€” done

- [x] `bluff` module test-first: text normalization (trim, case-fold, Unicode, diacritics) and near-duplicate detection (edit distance + token overlap) â€” `src/bluff/text.ts`, 36 tests
- [x] Abuse filter (EN + Hinglish, leetspeak, padding, spaced-out evasion, whole-word matching) with `off`/`mask`/`block` modes â€” `src/bluff/moderation.ts`, 65 tests incl. false-positive and expansion-DoS guards
- [x] Seed pack: 20 prompts with truths and placeholders in `scripts/seeds/bluff.json`, validated by 14 content tests
- [x] `bluff` module: phases `prompt â†’ writing â†’ voting â†’ reveal â†’ scores â†’ finished`, scoring (1000 truth / 500 per fool), auto-fill, ties, pause/resume, review queue â€” `src/bluff/module.ts`, 47 tests + 49 defensive/regression tests
- [x] **Anonymity proof**: authorship absent from every view in every pre-reveal phase â€” 11 tests
- [x] Server adapter (`apps/server/src/games/adapters/bluff.ts`) reusing `GameRunner` (no new runner), registered in `session.ts` â€” 13 tests
- [x] UIs: writing screen with live char counter and safe-submission feedback; voting list; host reveal animation â€” `bluff-controller.tsx`, `bluff-host.tsx`
- [x] Moderation queue UI on the facilitator remote (approve / replace / remove)
- [x] Generic `override` facilitator command on the wire (`facilitatorCommandSchema` + `toFacilitatorCmd` allow-list per game)
- [x] Single game dispatch point for both surfaces â€” `apps/web/src/components/game-stage.tsx`
- [x] E2E with 12 players incl. one offensive submission and one real-answer submission â€” `scripts/e2e-bluff.mjs`, **32/32**

### Bugs found and fixed by this phase's checks

Each of these was caught by an acceptance check rather than by review, which is why they are recorded:

1. **Room wedged on the prompt beat.** The round was built only when writing opened, so `skip` during
   the announcement called `openVoting` with no round and returned `NO_ROUND` â€” the game could never
   continue. Now the round is built when the beat opens, and `openWriting` is the single way into
   writing (`start`, `skip`, and the beat timeout all use it).
2. **`skip` from `prompt` skipped writing entirely**, jumping to voting and auto-filling every answer.
   Now it opens writing; a second `skip` closes writing.
3. **Moderator decisions were lost when voting opened.** `openVoting` rebuilt the submission list and
   reset `review` to `pending`, silently undoing approve/remove/replace. Review state, text and
   moderation outcome now carry through the rebuild.
4. **`runner.start` did not honour its `Result` type** â€” a Zod error escaped instead of returning
   `ok: false`, so a caller checking `ok` could still crash. It now catches and returns
   `INVALID_GAME_CONFIG`, and `app.ts` maps that to a 400 (D-036).

### Evidence

| Check | Command | Result |
|---|---|---|
| Types | `pnpm typecheck` | clean |
| Lint + format | `pnpm lint`, `pnpm format:check` | clean |
| Unit/integration | `pnpm test` | 330 engine, 104 server, web suites pass |
| Coverage gate | `pnpm test` (engine) | 99.78% stmts / **95.05% branches** / 100% funcs |
| Build | `pnpm build` | 5/5 packages |
| Bluff acceptance | `pnpm test:bluff` | **32/32 checks** |
| Trivia acceptance (regression) | `pnpm test:trivia` | 18/18 checks |
| Lobby acceptance | `pnpm test:e2e` | 12/12 checks |

> Not verified: the moderation queue and reveal animation were exercised through the engine and the
> wire, not by a browser-driven test. There is no component-test harness for the web app yet; P6
> should add one before the UI surface grows further.

- [ ] `pnpm verify` + docs (PROGRESS/DECISIONS/RUNBOOK) + commit

### Acceptance evidence (P5, so far)

| Check | Result |
|---|---|
| `packages/game-engine` tsc | clean |
| `packages/game-engine` vitest | **272 passed** (11 files) |
| `apps/server` tsc | clean |
| `apps/server` vitest | **104 passed** (8 files) |
| Anonymity snapshot tests | 11/11 â€” names, ids and `author*` fields absent pre-reveal; present at reveal |


## P0 â€” Monorepo scaffold and tooling â€” done

- [x] pnpm workspaces + turbo monorepo matching Section 2 layout
- [x] Strict TS base configs in `packages/config` (`base`, `library`, `react`)
- [x] ESLint 9 flat config (typescript-eslint strict + stylistic, import ordering), Prettier, husky + lint-staged, `.editorconfig`
- [x] `packages/protocol` (Zod schemas, envelope, error codes, names, RNG) â€” builds and tested
- [x] `packages/game-engine` (GameModule contract, ranking, text/match helpers) â€” builds and tested
- [x] `packages/ui` (class helper + Tailwind preset stub; design system lands in P2)
- [x] `apps/server`: Fastify boots, `/healthz`, `/readyz`, `/metrics`, `/api/public/config`, Zod env validation, pino with redaction
- [x] `apps/web`: Vite + React 18 + Tailwind, routes `/`, `/host`, `/play`, `/admin`
- [x] `infra/`: docker-compose (postgres, redis, server, web), Dockerfiles, nginx config, `.env.example`
- [x] GitHub Actions CI: install â†’ format check â†’ typecheck â†’ lint â†’ test â†’ build â†’ audit
- [x] `RUNBOOK.md`

### Acceptance evidence (P0)

| Check | Result |
|---|---|
| `pnpm install` | clean (build approvals pinned in `pnpm-workspace.yaml`) |
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass â€” 24 tests (protocol 14, game-engine 4, server 4, ui 2) |
| `pnpm build` | 5/5 tasks pass; web bundle 163.55 kB / **53.31 kB gzip** (budget 180 kB) |
| Server boot | `GET /healthz` â†’ 200, `/readyz` â†’ 200, `/metrics` â†’ 200, `/api/public/config` â†’ 200 |
| `docker compose up` | **not run locally â€” Docker is not installed on this machine.** Compose file, Dockerfiles and nginx config are written and syntactically reviewed; must be verified on a host with Docker (see DECISIONS D-006). |

## P1 â€” Protocol package and realtime core â€” done

### Protocol (`packages/protocol`)

- [x] Versioned envelope `{ v, opId?, t, payload }`; `PROTOCOL_VERSION = 1`
- [x] Clientâ†’server intents: `room.create/join/leave/lock`, `player.kick/mute/ban`, `ping`, `state.requestSnapshot`, `game.intent`, `game.facilitator`
- [x] Serverâ†’client: `pong`, `state.snapshot`, `state.delta`, `room.restore`, `game.event`, `error`, plus `ack`
- [x] `parseClientMessage` returns a typed `ParseResult` with `VERSION_UNSUPPORTED`, `INVALID_PAYLOAD`, `MALFORMED_FRAME`
- [x] Name hardening: Unicode letters/marks/digits allow-list, control + bidi characters stripped, `nameKey` folding (Devanagari-safe)
- [x] `applyPatch`/`applyPatches` dotted-path engine (no prototype writes; uses `Reflect.deleteProperty`)
- [x] Seeded RNG (mulberry32) shared by engine and tests

### Realtime core (`apps/server`)

- [x] `rooms/room-manager.ts` â€” authoritative room table: create/join/leave, seat allocation, unique names, facilitator PIN, capacity, lock, idle/ended TTL sweeper, host reclaim + grace window, kick/ban/unban/mute, versioned state, snapshot (de)serialisation
- [x] `rooms/tokens.ts` â€” HMAC-SHA256 session tokens (`r/p/s/ro/iat/exp/j`), timing-safe compare, explicit `malformed|bad_signature|expired|invalid_claims`
- [x] `rooms/codes.ts` â€” CSPRNG codes from the 32-char unambiguous alphabet, collision retry
- [x] `rooms/snapshot-store.ts` â€” Redis store + in-memory fallback with identical semantics
- [x] `rooms/snapshot-service.ts` â€” batched flush of dirty rooms, restore on boot, ended-room pruning, deleted-room pruning
- [x] `realtime/gateway.ts` â€” Socket.IO: origin allow-list, `maxHttpBufferSize`, per-socket intent limiter, per-IP join limiter, `opId` dedupe, `ping`/`pong` RTT, snapshot vs delta broadcast, per-role views
- [x] `realtime/rtt.ts` â€” EWMA (α 0.2) with outlier clamp, half-RTT `effectiveTs`
- [x] `realtime/dedupe.ts` â€” per-seat bounded store (256)
- [x] `realtime/rate-limit.ts` â€” token buckets, LRU-bounded key map
- [x] `realtime/views.ts` â€” role-filtered projections; players never receive the facilitator PIN
- [x] `app.ts` â€” manager/gateway/snapshot wiring, degraded-Redis fallback, graceful shutdown with final flush, `GET /api/rooms/:code`
- [x] Per-instance Prometheus registry (multiple app instances no longer collide)

### Acceptance evidence (P1)

| Check | Result |
|---|---|
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass â€” **90 tests** (protocol 19, game-engine 4, ui 2, server 65) |
| `pnpm build` | 5/5 tasks pass |
| `pnpm format:check` | clean |
| Live server (`node dist/index.js`) | `/healthz`, `/readyz`, `/metrics`, `/api/public/config` all 200; no stderr |
| `node test/live-smoke.mjs` against the built server | **15/15 checks pass** â€” create, join, PIN hidden from players, refresh-resume, kick + fatal error, kicked seat refuses resume, lock, locked-room refusal, malformed intent rejected |
| 200 concurrent clients in one room | all seated (`members.size === 201`) and all snapshots delivered, well under the 5 s guard |
| 200 malformed frames | server stays responsive, every frame counted as a rejection |
| Cross-room isolation | no room's state or code ever appears in another room's frames; foreign tokens cannot resume seats; PINs differ |
| Snapshot restart | rooms restored after a fresh manager boots; ended rooms pruned; expired rooms deleted from the store |

## P2 â€” Design system and UI foundation â€” done

### Design decisions

- [x] `design-system/MASTER.md` â€” style direction (**Vibrant & Block-based**), palette, type scale, spacing, motion, component states, a11y commitments, tenant theming model
- [x] Semantic token layer `packages/ui/src/tokens.css` â€” light + dark, answer slots, ink-on-tint variants, medal tints, reduced-motion overrides
- [x] `packages/ui/tailwind-preset.ts` â€” every colour mapped to a CSS variable (no build step to retheme)

### Components (`packages/ui`)

- [x] Core: `Button`, `IconButton`, `Input`, `Card`, `Badge`, `Avatar`, `Modal` (Radix, bottom-sheet on mobile), `Toast` (Radix), `CountdownRing`/`CountdownBar`, `Leaderboard`/`LeaderboardRow`, `AnswerButton`, `ProgressSteps`, `ConnectionBanner`, `EmptyState`, `Skeleton`
- [x] Host primitives: `HostStage`, `QRCard`, `PlayerChips`, `ScoreboardPanel`
- [x] Controller primitives: `ControllerShell` (safe-area + sticky thumb zone), `BigTapGrid`, `WaitingScreen`
- [x] Motion presets (`motion.ts`) + `prefersReducedMotion`
- [x] Tenant theming (`theme.ts`) â€” WCAG-derived foregrounds, `ensureContrastOnWhite`, `bestForeground`, `inkOn`

### App surfaces

- [x] `/styleguide` route â€” every component, light/dark, three tenant themes; lazy-loaded so it never ships to a phone
- [x] i18n EN + HI (Devanagari via Noto Sans Devanagari; `hi-IN` â†’ `hi`; EN fallback)
- [x] `scripts/check-tokens.mjs` â€” fails the build on any raw hex outside the token layer; wired into CI
- [x] `scripts/screenshot-styleguide.mjs` â€” Playwright screenshots + audit (accessible names, 44px targets, overflow, contrast)

### Acceptance evidence (P2)

| Check | Result |
|---|---|
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass â€” **110 tests** (protocol 19, game-engine 4, ui 22, server 65) |
| `pnpm check:tokens` | pass â€” 31 files scanned, **no raw hex outside the token layer** |
| `pnpm build` | 5/5 tasks pass; entry **90.50 kB gzip**, styleguide split out (23.25 kB gzip) |
| `pnpm format:check` | clean |
| Styleguide screenshots + audit | **8/8 pass** â€” 4 theme variants × 360×800 and 1920×1080: zero contrast failures, zero horizontal overflow, zero unnamed controls, zero small targets, zero failed requests |
| Tenant robustness test | 14 brand colours × light/dark: brand text, brand-ink-on-soft and accent text all â‰¥ 4.5:1 |
| P1 regression | live server `/readyz` 200 and `live-smoke.mjs` **15/15** still pass |

**Defects found and fixed by the audit (not visible in code review):**

1. `<App>` rendered `<Routes>` with **no `<BrowserRouter>`** â€” the entire web app was blank at every route since P0. Added the router in `main.tsx`.
2. Tailwind was **not processing `@tailwind` at all** (3.8 kB passthrough CSS, no utilities). Moved to Vite's `css.postcss` with an explicit config; CSS is now 26.7 kB with real utilities.
3. `text-brand` on `bg-brand-soft` measured **4.24:1** (AA fail) in badges, chips, "(you)" and progress steps â†’ added `--brand-ink` / `--accent-ink` / `--answer-*-ink` tokens.
4. Avatar initials on soft tints measured **4.4:1**; leaderboard rank badges used `color-mix` at alpha and measured **2.68:1** â†’ replaced with opaque `--medal-*` tokens.
5. `QRCard` overflowed a 360px viewport by **95px**; decorative backdrop blobs used `vmax` and escaped their container â†’ stacked layout + fixed sizes.
6. Hand-written `fonts.gstatic.com` URLs **404'd** â†’ replaced with the Google Fonts CSS API via `<link>`.

## P3 â€” Host screen, controller, networking, PWA â€” done

### Networking layer (`apps/web/src/net`)

- `socket-service.ts` â€” the single typed socket. Owns reconnect (exponential backoff **with full jitter**, capped at 15 s, 12 attempts), an intent queue that flushes on reconnect, `opId` generation with promise-based acks, RTT EWMA + server clock offset, and a structural (not Zod) inbound guard.
- `session.ts` â€” `sessionStorage` seat persistence (`roomCode`, `playerId`, `sessionToken`, `role`, `facilitatorPin`) and `localStorage` display-name memory, so a refresh or a screen lock never costs a seat.
- `session-provider.tsx` â€” one `SocketService` per app; mirrors state into the store, resumes the stored seat after every reconnect, and routes terminal errors (kicked/banned/expired) to a dedicated screen.
- `error-messages.ts` â€” maps protocol error codes to i18n keys; unknown codes degrade to a generic message.

### State (`apps/web/src/state/game-store.ts`)

Zustand store holding the wire snapshot and applying server deltas to it directly (the server diffs the same shape, so there is no translation layer to drift). Detects `fromVersion` gaps, flags `resyncing`, and the provider requests a fresh snapshot. Ignores stale snapshots that would move the version backwards.

### Surfaces (`apps/web/src/routes`)

- `/host` â€” create room, giant room code, QR + join URL, animated roster with kick/ban controls, lock/unlock, game queue picker, start, cumulative leaderboard, facilitator PIN display, end-room confirmation.
- `/play` â€” join by query-param code (QR) or manual entry, display name + avatar picker, waiting room, connection banner, resync indicator, leaderboard between games, kicked/banned screens, and translated errors for `ROOM_NOT_FOUND` / `ROOM_LOCKED` / `ROOM_FULL` / `NAME_TAKEN`.
- `components/player-list.tsx` â€” seat-ordered roster with per-player facilitator actions as real intents.

### PWA

- `vite-plugin-pwa` with `autoUpdate`, precached shell (10 entries) and a **navigation denylist for `/api` and `/socket.io`** so realtime traffic is never served from cache.
- Hand-written `public/manifest.webmanifest` (standalone, maskable icon, shortcuts) + `public/icons/*.png` generated from the design tokens by `scripts/make-icons.py`.
- Fonts moved to a non-blocking `media="print"` â†’ `onload` swap; Google Fonts no longer counts as a render-blocking resource.

### Acceptance evidence (P3)

| Check | Result |
|---|---|
| `pnpm verify` | green â€” format clean, typecheck 8/8, lint 3/3 (0 warnings), tokens clean (38 files), **127 tests** (protocol 19, game-engine 4, ui 22, web 17, server 65), build 5/5 |
| `pnpm test:e2e` (`scripts/e2e-lobby.mjs`) | **12/12** â€” 1 host + **20 players** in separate browser contexts joining by QR URL; refresh returns to the same seat with **no duplicate**; lock refuses a late join with a clear message; kick shows the kicked screen and removes the seat; a kicked seat cannot resume by refresh; a11y audit clean on both surfaces |
| `pnpm test:pwa` (`scripts/e2e-pwa.mjs`) | **12/12** â€” manifest served with real PNG icons incl. maskable; service worker activates, controls the page and precaches the shell; `/socket.io` and `/api` never cached; **an offline reload still serves the app shell** |
| `pnpm test:lighthouse` | **performance 92, accessibility 100, best-practices 100** under throttled mobile (FCP 2.5 s, LCP 2.7 s, TBT 50 ms, CLS 0.046) |
| P1 regression | `/readyz` 200 and `live-smoke.mjs` **ALL LIVE CHECKS PASSED** |

**Defects found and fixed during P3 (all caught by actually running the flows):**

1. Failed intents **never rejected**: the server sent `error` frames without the causing `opId`, so every rejected intent (lock, kick, name clash) sat until its 10 s timeout and the UI said "took too long". Fixed server-side with an `inFlightOpId` on the socket context that `sendError` attaches automatically, so no call site can forget.
2. A refresh **dropped the player back to the join form** even though the seat was alive: `useResumeOnMount` existed but was never called. Wired into both `/host` and `/play`.
3. `vite preview` had **no proxy at all**, so the built app tried to reach the API on its own origin and every socket failed. Added a preview proxy.
4. The preview proxy targeted `localhost`, which resolves to `::1` first on Windows while the server binds `0.0.0.0` â†’ **500 on every upgrade**. Switched to `127.0.0.1`.
5. `normaliseCode` mapped `O`â†’`0` and `I`â†’`1`, i.e. **into characters the room-code alphabet does not contain**, corrupting every code containing `O`. Now only strips characters absent from the alphabet (`0`, `1`, `I`).
6. Zod was being bundled into the browser (**146 kB**) for inbound validation the client did not need. Split a Zod-free `@party/protocol/runtime` entry (plus Zod-free `message-types.ts` and `envelope.ts`): entry chunk **449 kB â†’ 392 kB raw, 142 kB â†’ 129 kB gzip**, Lighthouse performance 89 â†’ 92.
7. Google Fonts was a **render-blocking stylesheet** (855 ms on throttled mobile) â†’ non-blocking load.

## P4 â€” Game 1: Trivia Blitz â€” done

### Game module (`packages/game-engine/src/trivia`)

- `config.ts` â€” Zod config with defaults (10 questions, 20 s timer, 1000 base points, speed + streak bonuses on); the timer is clamped to the spec's 5â€“60 s.
- `scoring.ts` â€” pure rules: `round(base × (0.5 + 0.5 × timeRemainingFraction))`, streak `+10%` per consecutive correct answer capped at `+50%`, wrong/no answer `0`. Rounded **once, at the end**, so the streak applies to the unrounded speed result.
- `module.ts` â€” phase machine `intro â†’ question â†’ locked â†’ reveal â†’ leaderboard â†’ finished`, first-answer-locks, pause/resume, `extendTimer`, `skip`, late joins, team scores, fastest-correct, answer distribution. Time remaining is measured against the **total** window, so pausing or extending cannot manufacture a perfect score.
- Role projection: players get `correctIndex: null` and no `explanation` until reveal; the host sees the full question. Both views carry `windowMs`; players get `timeRemainingMs` only after reveal (see D-038).
- `scripts/seeds/trivia.json` â€” 30 questions (10 India, 10 General, 10 Work) with explanations, validated by a schema + corporate-safety test.

### Server (`apps/server/src/games`)

- `runner.ts` â€” one generic `GameRunner` for every game: start/tick/intent/facilitator/views/standings, half-RTT compensation into `effectiveTs`, identity-checked state updates, `onComplete` exactly once (it also **resets `completedAt` on start** â€” the bug that would have meant the second game never completed).
- `session.ts` â€” per-room `GameSession` owning the 200 ms tick (unref'd) and late-join seat sync; disposed with the room.
- `adapters/trivia.ts` â€” loads the seed pack (cached) and erases the module's state type at the one audited boundary (D-033).
- `facilitator.ts` â€” `toFacilitatorCmd` translates the **wire** command (`{ cmd }`) into the **engine** command (`{ type }`) instead of casting, so a mismatch is a compile error.
- `POST /api/rooms/:code/games` â€” host-only, token-checked, rate-limited; 400 for an unknown game or an invalid config (D-036), 409 for `GAME_IN_PROGRESS` / `NO_PLAYERS`, 401/403 for a bad or cross-room token.

### UI (`apps/web/src/components`)

- `trivia-controller.tsx` â€” phone view: defensive parser for the player payload, four answer buttons on the design system's colour+shape+letter slots, countdown bar with an honest `windowMs` denominator, locked/reveal/leaderboard/finished states, and a failed intent re-enables the button.
- `trivia-host.tsx` â€” big screen: question, four answer tiles with tally bars, answered counter, countdown ring, and Skip / +30 s / Pause / End controls as facilitator commands.

### Acceptance evidence (P4)

| Check | Result |
|---|---|
| `pnpm verify` | **green** â€” format clean, typecheck 8/8, lint 3/3 (0 warnings), tokens clean, **257 tests** (protocol 19, game-engine 108, ui 22, web 17, server 91), build 5/5 |
| Game-engine coverage | **99.79% statements / 98.26% branches / 100% functions** (gate 95%) |
| `pnpm test:trivia` (`scripts/e2e-trivia.mjs`) | **18/18**, three consecutive runs â€” 1 host + **30 players**, 5 questions: all **150** answers accepted, no player saw the answer before reveal, and the final scores **equal an independent recomputation** from the revealed timings and the spec formula (not from the engine's own scorer) |
| `pnpm test:load` (`scripts/load-500.mjs`) | **8/8** â€” **500 bots** in one room, 3 questions, **1500/1500 answers accepted, zero dropped**; server-side intent-handling **p95 = 10 ms** against the 50 ms budget |
| P1/P3 regression | `/readyz` 200; lobby and PWA suites unchanged and still passing |

**Defects found and fixed during P4 (all caught by actually running the flows):**

1. **`broadcastSnapshot` hardcoded `game: null`**, so the host never received a game view and the start flow hung. It now consults `gameViewFor`.
2. **Reconnect deltas were the entire roster mechanism**: a client that only tracked `state.snapshot` never saw players join. The acceptance tracker had to apply `state.delta` patches â€” worth knowing, because the web store already did.
3. **`completedAt` was never cleared on `start()`**, so a second game in the same room would never fire `onComplete`. Found by inspection, not by a failing test.
4. **An invalid game config returned 500** with a Zod stack trace (`questionTimerSec: 4` vs a 5 s minimum). Now a 400 `INVALID_GAME_CONFIG`, with a test.
5. **The final leaderboard was empty at `finished`** â€” the host had nothing to show at the end of the game. `leaderboard` is now non-null while finished. This also **exposed a vacuous pass**: my score assertions compared against an empty board and passed trivially, so a "board lists every player" assertion now runs first.
6. **O(n²) broadcast cost** (D-037): the room projection was rebuilt per socket and every answer fanned out to all 500 sockets. 500 joins 143 s â†’ 62 s; 100 answers 1838 ms â†’ 102 ms; 400 answers (timing out) â†’ 1504 ms. This is the difference between "works in a demo" and "works for 500 people".
7. **A late answer surfaced as `NOT_ALLOWED`**, sending diagnosis down a false auth path. Now `PHASE_MISMATCH`, with a test (D-040).

## Known follow-ups carried into later phases

- P5â€“P8: the remaining four games plug into `GameRunner` via an adapter each; `onGameIntent`/`onGameFacilitator` are live.
- P9: Postgres/Redis become required; `/readyz` should probe them rather than trusting the store's last known state.
- P11: review the `socket.io` polling upgrade path and add per-room subscribe limits.
- P12: promote the 500-bot script into a formal k6/artillery profile; the answer burst currently shares one event loop with the 500 client sockets (D-039), so harness-side latency is context, not a criterion.
- Known limitation: a 500-seat lobby join storm still takes ~62 s end-to-end because each join rebroadcasts the roster. That is acceptable for a room filling over minutes, but a burst-admission path is the next scalability step if a venue ever needs 500 phones in 10 s.
- `docker compose up` remains unverified on this machine (no Docker) â€” see DECISIONS D-006.
