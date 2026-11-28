# PROGRESS

> Maintained by the build harness. Status values: `todo / doing / done / blocked`.
> **Next action** is always at the top of the phase table's first `doing` row.

Last updated: 2026-11-29 (P6 complete: Survey Showdown engine, server adapter, board/controller UI, 12-player E2E with a steal)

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
| P7 | Game 4: Draw & Guess | todo |
| P8 | Game 5: Guess the Colleague | todo |
| P9 | Backend API, multi-tenancy, admin dashboard | todo |
| P10 | Robustness and observability pass | todo |
| P11 | Security hardening | todo |
| P12 | Testing suite consolidation and load tooling | todo |
| P13 | Deployment and delivery | todo |
| P14 | Karaoke (gated — awaiting client license confirmation) | blocked |

**Next action:** P7 — Draw & Guess: read the spec block, then build the engine module test-first.

## P6 — Game 3: Survey Showdown — done

Planned order (each step verified before the next):

- [x] Matcher test-first, ≥ 60 cases — `src/survey/match.ts`, **65 tests** (exact, alias, plural, conservative fuzzy; near-miss rejects; Indian-English romanisations)
- [x] Buzzer arbitration on RTT-compensated server receive time — `src/survey/buzzer.ts`, **21 tests** incl. determinism, order-independence and fairness over 30 consecutive ties
- [x] `survey` module: `question → faceoff → play → steal → reveal_all → score`, 3 strikes, steal, round multipliers, rotating captains, teammate suggestions — `src/survey/module.ts`, **52 tests**
- [x] Seed pack `scripts/seeds/survey.json` — 15 questions, 5 answers each, with aliases; **17 content tests** (score curve, self-matching, alias self-matching, reveal-safety)
- [x] Server adapter over the existing `GameRunner`, registered in `session.ts` — `apps/server/src/games/adapters/survey.ts`, **16 tests**; `override: ['acceptAs']` added to the per-game override allow-list
- [x] Defensive/guard suites — 71 further engine tests across `survey-defensive` / `survey-coverage` / `survey-guards`
- [x] Host board UI (flip animations, strike overlay, team scores) + controller UI (buzzer, captain input, suggestions) — `survey-host.tsx`, `survey-controller.tsx`, wired through `game-stage.tsx`
- [x] E2E: 2 teams × 6 players, a full round including a steal — `scripts/e2e-survey.mjs`, **25/25**

### P6 bugs found so far

1. **The buzzer tie-break never rotated.** `decideTie` selected the team with the fewest *losses*, and a
   team that never won also never lost, so it stayed at zero and won every tie forever. Counting tie
   **wins** instead is the correct fairness rule (D-051).
2. **`singularize` truncated short words** — `bus → bu`, which would let "Bus" match a "Bu" answer
   through the plural tier. Guarded to words long enough to actually be plurals.
3. **Transpositions were rejected as near-misses** ("chia" for "chai") because the same-first-letter
   guard fired before distance was considered. A same-letter-multiset input is now accepted as a typo.
4. **Numeric answers matched fuzzily** — "43" scored "42". Digits are now exact-match only.
5. **Captains did not exist until the first round had begun.** A team with no captain cannot buzz, and
   buzzing is the first thing in the game, so the buzzer was dead on an otherwise valid room.
6. **The game could not be paused when a phase had no deadline.** `pausedAt` doubled as the pause flag
   and the stored deadline, so a null deadline read as "not paused". Replaced with a boolean `paused`
   flag plus `pausedRemainingMs` (D-052).
7. **An emptied team could inherit the board**, stalling a round after every member of the controlling
   team was kicked. Control now goes only to a team that has players.
8. **An emptied team looked like it had a captain** — `withCaptains` wrote `''` where it meant "none".
9. **The board was empty until `start`** — `init` left `questionId` null, so the host view had no prompt
   the moment a game existed. Round 0 is now dealt in `init`.
10. **Coverage gate fell to 89.7%** when the module landed, then to 94.68%. The guard suites above close
    the real branches; the remaining uncovered arms are `??` fallbacks that cannot be reached through
    the public API.
11. **The winning team never got to guess.** The guess window was computed as *faceoff deadline +
    guessMs*, but the faceoff deadline has already passed at the moment of the press (that is what
    "buzzing just in time" means), so the round jumped straight from `faceoff` to `steal`. The window
    now starts from the compensated press time (D-055). Only the E2E caught this — every unit test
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

- Engine: `packages/game-engine/src/survey/{match,buzzer,config,module}.ts` — **570 tests / 19 files**
  repo-wide for the engine, coverage **99.7% statements / 95.07% branches / 99.13% functions** (gate is
  95/95, so it passes).
- Server adapter: 16 tests; `override: ['acceptAs']` on the per-game allow-list.
- UI: `survey-host.tsx` (flip board, strike overlay, per-team scores, phase controls) and
  `survey-controller.tsx` (buzzer, captain answer box, teammate suggestions, strikes) — both routed
  from `game-stage.tsx`; `survey` added to `PLAYABLE` in `routes/host.tsx`.
- Acceptance: `scripts/e2e-survey.mjs` — **25/25**, 2 teams × 6 players, full round with a steal,
  independence of the scorer proved by recomputing points from the shipped pack.
- `pnpm verify` green (format, typecheck, lint, tokens, tests, build).

## P5 — Game 2: Bluff — done

- [x] `bluff` module test-first: text normalization (trim, case-fold, Unicode, diacritics) and near-duplicate detection (edit distance + token overlap) — `src/bluff/text.ts`, 36 tests
- [x] Abuse filter (EN + Hinglish, leetspeak, padding, spaced-out evasion, whole-word matching) with `off`/`mask`/`block` modes — `src/bluff/moderation.ts`, 65 tests incl. false-positive and expansion-DoS guards
- [x] Seed pack: 20 prompts with truths and placeholders in `scripts/seeds/bluff.json`, validated by 14 content tests
- [x] `bluff` module: phases `prompt → writing → voting → reveal → scores → finished`, scoring (1000 truth / 500 per fool), auto-fill, ties, pause/resume, review queue — `src/bluff/module.ts`, 47 tests + 49 defensive/regression tests
- [x] **Anonymity proof**: authorship absent from every view in every pre-reveal phase — 11 tests
- [x] Server adapter (`apps/server/src/games/adapters/bluff.ts`) reusing `GameRunner` (no new runner), registered in `session.ts` — 13 tests
- [x] UIs: writing screen with live char counter and safe-submission feedback; voting list; host reveal animation — `bluff-controller.tsx`, `bluff-host.tsx`
- [x] Moderation queue UI on the facilitator remote (approve / replace / remove)
- [x] Generic `override` facilitator command on the wire (`facilitatorCommandSchema` + `toFacilitatorCmd` allow-list per game)
- [x] Single game dispatch point for both surfaces — `apps/web/src/components/game-stage.tsx`
- [x] E2E with 12 players incl. one offensive submission and one real-answer submission — `scripts/e2e-bluff.mjs`, **32/32**

### Bugs found and fixed by this phase's checks

Each of these was caught by an acceptance check rather than by review, which is why they are recorded:

1. **Room wedged on the prompt beat.** The round was built only when writing opened, so `skip` during
   the announcement called `openVoting` with no round and returned `NO_ROUND` — the game could never
   continue. Now the round is built when the beat opens, and `openWriting` is the single way into
   writing (`start`, `skip`, and the beat timeout all use it).
2. **`skip` from `prompt` skipped writing entirely**, jumping to voting and auto-filling every answer.
   Now it opens writing; a second `skip` closes writing.
3. **Moderator decisions were lost when voting opened.** `openVoting` rebuilt the submission list and
   reset `review` to `pending`, silently undoing approve/remove/replace. Review state, text and
   moderation outcome now carry through the rebuild.
4. **`runner.start` did not honour its `Result` type** — a Zod error escaped instead of returning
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
| Anonymity snapshot tests | 11/11 — names, ids and `author*` fields absent pre-reveal; present at reveal |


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

## P2 — Design system and UI foundation — done

### Design decisions

- [x] `design-system/MASTER.md` — style direction (**Vibrant & Block-based**), palette, type scale, spacing, motion, component states, a11y commitments, tenant theming model
- [x] Semantic token layer `packages/ui/src/tokens.css` — light + dark, answer slots, ink-on-tint variants, medal tints, reduced-motion overrides
- [x] `packages/ui/tailwind-preset.ts` — every colour mapped to a CSS variable (no build step to retheme)

### Components (`packages/ui`)

- [x] Core: `Button`, `IconButton`, `Input`, `Card`, `Badge`, `Avatar`, `Modal` (Radix, bottom-sheet on mobile), `Toast` (Radix), `CountdownRing`/`CountdownBar`, `Leaderboard`/`LeaderboardRow`, `AnswerButton`, `ProgressSteps`, `ConnectionBanner`, `EmptyState`, `Skeleton`
- [x] Host primitives: `HostStage`, `QRCard`, `PlayerChips`, `ScoreboardPanel`
- [x] Controller primitives: `ControllerShell` (safe-area + sticky thumb zone), `BigTapGrid`, `WaitingScreen`
- [x] Motion presets (`motion.ts`) + `prefersReducedMotion`
- [x] Tenant theming (`theme.ts`) — WCAG-derived foregrounds, `ensureContrastOnWhite`, `bestForeground`, `inkOn`

### App surfaces

- [x] `/styleguide` route — every component, light/dark, three tenant themes; lazy-loaded so it never ships to a phone
- [x] i18n EN + HI (Devanagari via Noto Sans Devanagari; `hi-IN` → `hi`; EN fallback)
- [x] `scripts/check-tokens.mjs` — fails the build on any raw hex outside the token layer; wired into CI
- [x] `scripts/screenshot-styleguide.mjs` — Playwright screenshots + audit (accessible names, 44px targets, overflow, contrast)

### Acceptance evidence (P2)

| Check | Result |
|---|---|
| `pnpm typecheck` | 8/8 tasks pass |
| `pnpm lint` | 3/3 tasks pass, 0 warnings |
| `pnpm test` | 8/8 tasks pass — **110 tests** (protocol 19, game-engine 4, ui 22, server 65) |
| `pnpm check:tokens` | pass — 31 files scanned, **no raw hex outside the token layer** |
| `pnpm build` | 5/5 tasks pass; entry **90.50 kB gzip**, styleguide split out (23.25 kB gzip) |
| `pnpm format:check` | clean |
| Styleguide screenshots + audit | **8/8 pass** — 4 theme variants × 360×800 and 1920×1080: zero contrast failures, zero horizontal overflow, zero unnamed controls, zero small targets, zero failed requests |
| Tenant robustness test | 14 brand colours × light/dark: brand text, brand-ink-on-soft and accent text all ≥ 4.5:1 |
| P1 regression | live server `/readyz` 200 and `live-smoke.mjs` **15/15** still pass |

**Defects found and fixed by the audit (not visible in code review):**

1. `<App>` rendered `<Routes>` with **no `<BrowserRouter>`** — the entire web app was blank at every route since P0. Added the router in `main.tsx`.
2. Tailwind was **not processing `@tailwind` at all** (3.8 kB passthrough CSS, no utilities). Moved to Vite's `css.postcss` with an explicit config; CSS is now 26.7 kB with real utilities.
3. `text-brand` on `bg-brand-soft` measured **4.24:1** (AA fail) in badges, chips, "(you)" and progress steps → added `--brand-ink` / `--accent-ink` / `--answer-*-ink` tokens.
4. Avatar initials on soft tints measured **4.4:1**; leaderboard rank badges used `color-mix` at alpha and measured **2.68:1** → replaced with opaque `--medal-*` tokens.
5. `QRCard` overflowed a 360px viewport by **95px**; decorative backdrop blobs used `vmax` and escaped their container → stacked layout + fixed sizes.
6. Hand-written `fonts.gstatic.com` URLs **404'd** → replaced with the Google Fonts CSS API via `<link>`.

## P3 — Host screen, controller, networking, PWA — done

### Networking layer (`apps/web/src/net`)

- `socket-service.ts` — the single typed socket. Owns reconnect (exponential backoff **with full jitter**, capped at 15 s, 12 attempts), an intent queue that flushes on reconnect, `opId` generation with promise-based acks, RTT EWMA + server clock offset, and a structural (not Zod) inbound guard.
- `session.ts` — `sessionStorage` seat persistence (`roomCode`, `playerId`, `sessionToken`, `role`, `facilitatorPin`) and `localStorage` display-name memory, so a refresh or a screen lock never costs a seat.
- `session-provider.tsx` — one `SocketService` per app; mirrors state into the store, resumes the stored seat after every reconnect, and routes terminal errors (kicked/banned/expired) to a dedicated screen.
- `error-messages.ts` — maps protocol error codes to i18n keys; unknown codes degrade to a generic message.

### State (`apps/web/src/state/game-store.ts`)

Zustand store holding the wire snapshot and applying server deltas to it directly (the server diffs the same shape, so there is no translation layer to drift). Detects `fromVersion` gaps, flags `resyncing`, and the provider requests a fresh snapshot. Ignores stale snapshots that would move the version backwards.

### Surfaces (`apps/web/src/routes`)

- `/host` — create room, giant room code, QR + join URL, animated roster with kick/ban controls, lock/unlock, game queue picker, start, cumulative leaderboard, facilitator PIN display, end-room confirmation.
- `/play` — join by query-param code (QR) or manual entry, display name + avatar picker, waiting room, connection banner, resync indicator, leaderboard between games, kicked/banned screens, and translated errors for `ROOM_NOT_FOUND` / `ROOM_LOCKED` / `ROOM_FULL` / `NAME_TAKEN`.
- `components/player-list.tsx` — seat-ordered roster with per-player facilitator actions as real intents.

### PWA

- `vite-plugin-pwa` with `autoUpdate`, precached shell (10 entries) and a **navigation denylist for `/api` and `/socket.io`** so realtime traffic is never served from cache.
- Hand-written `public/manifest.webmanifest` (standalone, maskable icon, shortcuts) + `public/icons/*.png` generated from the design tokens by `scripts/make-icons.py`.
- Fonts moved to a non-blocking `media="print"` → `onload` swap; Google Fonts no longer counts as a render-blocking resource.

### Acceptance evidence (P3)

| Check | Result |
|---|---|
| `pnpm verify` | green — format clean, typecheck 8/8, lint 3/3 (0 warnings), tokens clean (38 files), **127 tests** (protocol 19, game-engine 4, ui 22, web 17, server 65), build 5/5 |
| `pnpm test:e2e` (`scripts/e2e-lobby.mjs`) | **12/12** — 1 host + **20 players** in separate browser contexts joining by QR URL; refresh returns to the same seat with **no duplicate**; lock refuses a late join with a clear message; kick shows the kicked screen and removes the seat; a kicked seat cannot resume by refresh; a11y audit clean on both surfaces |
| `pnpm test:pwa` (`scripts/e2e-pwa.mjs`) | **12/12** — manifest served with real PNG icons incl. maskable; service worker activates, controls the page and precaches the shell; `/socket.io` and `/api` never cached; **an offline reload still serves the app shell** |
| `pnpm test:lighthouse` | **performance 92, accessibility 100, best-practices 100** under throttled mobile (FCP 2.5 s, LCP 2.7 s, TBT 50 ms, CLS 0.046) |
| P1 regression | `/readyz` 200 and `live-smoke.mjs` **ALL LIVE CHECKS PASSED** |

**Defects found and fixed during P3 (all caught by actually running the flows):**

1. Failed intents **never rejected**: the server sent `error` frames without the causing `opId`, so every rejected intent (lock, kick, name clash) sat until its 10 s timeout and the UI said "took too long". Fixed server-side with an `inFlightOpId` on the socket context that `sendError` attaches automatically, so no call site can forget.
2. A refresh **dropped the player back to the join form** even though the seat was alive: `useResumeOnMount` existed but was never called. Wired into both `/host` and `/play`.
3. `vite preview` had **no proxy at all**, so the built app tried to reach the API on its own origin and every socket failed. Added a preview proxy.
4. The preview proxy targeted `localhost`, which resolves to `::1` first on Windows while the server binds `0.0.0.0` → **500 on every upgrade**. Switched to `127.0.0.1`.
5. `normaliseCode` mapped `O`→`0` and `I`→`1`, i.e. **into characters the room-code alphabet does not contain**, corrupting every code containing `O`. Now only strips characters absent from the alphabet (`0`, `1`, `I`).
6. Zod was being bundled into the browser (**146 kB**) for inbound validation the client did not need. Split a Zod-free `@party/protocol/runtime` entry (plus Zod-free `message-types.ts` and `envelope.ts`): entry chunk **449 kB → 392 kB raw, 142 kB → 129 kB gzip**, Lighthouse performance 89 → 92.
7. Google Fonts was a **render-blocking stylesheet** (855 ms on throttled mobile) → non-blocking load.

## P4 — Game 1: Trivia Blitz — done

### Game module (`packages/game-engine/src/trivia`)

- `config.ts` — Zod config with defaults (10 questions, 20 s timer, 1000 base points, speed + streak bonuses on); the timer is clamped to the spec's 5–60 s.
- `scoring.ts` — pure rules: `round(base × (0.5 + 0.5 × timeRemainingFraction))`, streak `+10%` per consecutive correct answer capped at `+50%`, wrong/no answer `0`. Rounded **once, at the end**, so the streak applies to the unrounded speed result.
- `module.ts` — phase machine `intro → question → locked → reveal → leaderboard → finished`, first-answer-locks, pause/resume, `extendTimer`, `skip`, late joins, team scores, fastest-correct, answer distribution. Time remaining is measured against the **total** window, so pausing or extending cannot manufacture a perfect score.
- Role projection: players get `correctIndex: null` and no `explanation` until reveal; the host sees the full question. Both views carry `windowMs`; players get `timeRemainingMs` only after reveal (see D-038).
- `scripts/seeds/trivia.json` — 30 questions (10 India, 10 General, 10 Work) with explanations, validated by a schema + corporate-safety test.

### Server (`apps/server/src/games`)

- `runner.ts` — one generic `GameRunner` for every game: start/tick/intent/facilitator/views/standings, half-RTT compensation into `effectiveTs`, identity-checked state updates, `onComplete` exactly once (it also **resets `completedAt` on start** — the bug that would have meant the second game never completed).
- `session.ts` — per-room `GameSession` owning the 200 ms tick (unref'd) and late-join seat sync; disposed with the room.
- `adapters/trivia.ts` — loads the seed pack (cached) and erases the module's state type at the one audited boundary (D-033).
- `facilitator.ts` — `toFacilitatorCmd` translates the **wire** command (`{ cmd }`) into the **engine** command (`{ type }`) instead of casting, so a mismatch is a compile error.
- `POST /api/rooms/:code/games` — host-only, token-checked, rate-limited; 400 for an unknown game or an invalid config (D-036), 409 for `GAME_IN_PROGRESS` / `NO_PLAYERS`, 401/403 for a bad or cross-room token.

### UI (`apps/web/src/components`)

- `trivia-controller.tsx` — phone view: defensive parser for the player payload, four answer buttons on the design system's colour+shape+letter slots, countdown bar with an honest `windowMs` denominator, locked/reveal/leaderboard/finished states, and a failed intent re-enables the button.
- `trivia-host.tsx` — big screen: question, four answer tiles with tally bars, answered counter, countdown ring, and Skip / +30 s / Pause / End controls as facilitator commands.

### Acceptance evidence (P4)

| Check | Result |
|---|---|
| `pnpm verify` | **green** — format clean, typecheck 8/8, lint 3/3 (0 warnings), tokens clean, **257 tests** (protocol 19, game-engine 108, ui 22, web 17, server 91), build 5/5 |
| Game-engine coverage | **99.79% statements / 98.26% branches / 100% functions** (gate 95%) |
| `pnpm test:trivia` (`scripts/e2e-trivia.mjs`) | **18/18**, three consecutive runs — 1 host + **30 players**, 5 questions: all **150** answers accepted, no player saw the answer before reveal, and the final scores **equal an independent recomputation** from the revealed timings and the spec formula (not from the engine's own scorer) |
| `pnpm test:load` (`scripts/load-500.mjs`) | **8/8** — **500 bots** in one room, 3 questions, **1500/1500 answers accepted, zero dropped**; server-side intent-handling **p95 = 10 ms** against the 50 ms budget |
| P1/P3 regression | `/readyz` 200; lobby and PWA suites unchanged and still passing |

**Defects found and fixed during P4 (all caught by actually running the flows):**

1. **`broadcastSnapshot` hardcoded `game: null`**, so the host never received a game view and the start flow hung. It now consults `gameViewFor`.
2. **Reconnect deltas were the entire roster mechanism**: a client that only tracked `state.snapshot` never saw players join. The acceptance tracker had to apply `state.delta` patches — worth knowing, because the web store already did.
3. **`completedAt` was never cleared on `start()`**, so a second game in the same room would never fire `onComplete`. Found by inspection, not by a failing test.
4. **An invalid game config returned 500** with a Zod stack trace (`questionTimerSec: 4` vs a 5 s minimum). Now a 400 `INVALID_GAME_CONFIG`, with a test.
5. **The final leaderboard was empty at `finished`** — the host had nothing to show at the end of the game. `leaderboard` is now non-null while finished. This also **exposed a vacuous pass**: my score assertions compared against an empty board and passed trivially, so a "board lists every player" assertion now runs first.
6. **O(n²) broadcast cost** (D-037): the room projection was rebuilt per socket and every answer fanned out to all 500 sockets. 500 joins 143 s → 62 s; 100 answers 1838 ms → 102 ms; 400 answers (timing out) → 1504 ms. This is the difference between "works in a demo" and "works for 500 people".
7. **A late answer surfaced as `NOT_ALLOWED`**, sending diagnosis down a false auth path. Now `PHASE_MISMATCH`, with a test (D-040).

## Known follow-ups carried into later phases

- P5–P8: the remaining four games plug into `GameRunner` via an adapter each; `onGameIntent`/`onGameFacilitator` are live.
- P9: Postgres/Redis become required; `/readyz` should probe them rather than trusting the store's last known state.
- P11: review the `socket.io` polling upgrade path and add per-room subscribe limits.
- P12: promote the 500-bot script into a formal k6/artillery profile; the answer burst currently shares one event loop with the 500 client sockets (D-039), so harness-side latency is context, not a criterion.
- Known limitation: a 500-seat lobby join storm still takes ~62 s end-to-end because each join rebroadcasts the roster. That is acceptable for a room filling over minutes, but a burst-admission path is the next scalability step if a venue ever needs 500 phones in 10 s.
- `docker compose up` remains unverified on this machine (no Docker) — see DECISIONS D-006.
