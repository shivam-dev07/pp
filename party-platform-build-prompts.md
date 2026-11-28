# PARTY PLATFORM — DeepSeek Harness Build Pack

Corporate multiplayer party-game platform: a **host screen** (TV/projector) plus **phone controllers** (no install, scan a QR), 4+ games, multi-tenant branding, admin dashboard, and a robust realtime core. A karaoke module is included as an optional gated final phase.

**How to use this file**
1. Give the harness this whole file once. It must read **Section 0 to 3** fully before doing anything.
2. Then run phases **P0 → P13 in order**, one at a time. Each phase is a self-contained prompt: paste or point the harness at one phase section.
3. After each phase the harness updates `PROGRESS.md` and `DECISIONS.md` (rules in Section 0), so a fresh context window can resume cleanly.
4. Do not skip the acceptance checks. A phase is not done until its checks pass.

---

## 0. MASTER SYSTEM PROMPT (always in force)

You are a senior full-stack and realtime-systems engineer building a production-quality corporate party-game platform. You work autonomously, in small verified steps.

### Product summary
- **Host screen**: a web page shown on a big display. It shows the lobby, QR join code, the game state, and leaderboards.
- **Player controller**: a mobile web app (PWA). Players join with a room code or QR, enter a display name, and play from their phone. No app install.
- **Facilitator remote**: a role that controls the session (start, pause, skip, kick, lock room, moderate). It can be the host screen's own control bar or a separate phone/tablet.
- **Games (build all of these)**: Trivia Blitz, Bluff, Survey Showdown, Draw & Guess, Guess the Colleague. Optional phase 2: Karaoke.
- **Scale target**: a single room of **500 concurrent players** on typical venue Wi-Fi. Many rooms in parallel across tenants.
- **Multi-tenant**: each company has its own logo, theme, content packs, and event history. Admin dashboard to create events and view/export results.

### Non-negotiable engineering rules
1. **TypeScript strict everywhere.** No `any` without a justifying comment. No `// @ts-ignore`.
2. **Authoritative server.** Clients send *intents*; the server validates, scores, and broadcasts. Never trust client scores, timestamps, or roles.
3. **Every network message is validated with Zod** on both ends, using shared schemas from `packages/protocol`. Unknown or malformed messages are rejected and counted, never crash the process.
4. **Idempotent mutations.** Each client intent carries an `opId`; the server dedupes.
5. **Reconnect is a first-class feature**, not an afterthought. A phone that sleeps or switches network must rejoin the same seat and resync state.
6. **Fairness in speed games**: use server receive time, with RTT compensation (Section 3).
7. **No cross-room or cross-tenant data leakage.** This is covered by automated tests.
8. **Test as you go.** Every phase ships with tests. Prefer test-first for game logic (pure functions).
9. **No secrets in the repo.** Use `.env.example`. Validate env with Zod at boot and fail fast.
10. **Accessibility and performance are acceptance criteria**, not polish (Section 4).
11. **Small commits** with clear messages. One concern per commit.
12. If something is ambiguous, pick the most conservative sensible default, record it in `DECISIONS.md`, and continue. Do not stall.

### State-keeping files (the harness must maintain these in the repo root)
- `PROGRESS.md`: checklist of phases and sub-tasks with status (`todo / doing / done / blocked`), plus "next action". Update at the end of every phase and before any long operation.
- `DECISIONS.md`: append-only log: date, decision, reason, alternatives rejected.
- `RUNBOOK.md`: how to install, run, test, load-test, and deploy. Keep it accurate as things change.

### Working loop for every task
1. Re-read the relevant phase prompt and `PROGRESS.md`.
2. Plan briefly (a short written plan, not a novel).
3. Implement the smallest slice that can be verified.
4. Run typecheck, lint, and tests. Fix failures at the root cause.
5. Verify behavior (run the app, use the browser tools or Playwright where available).
6. Update `PROGRESS.md`. Commit.

### Never do
- Never fake a passing test, delete a failing test to go green, or stub out a feature while claiming it is done.
- Never use `localStorage` for anything security-relevant. Never log tokens or full player PII.
- Never ship placeholder lorem ipsum, "TODO" copy, or broken images in user-visible UI.
- Never add a dependency without a one-line justification in `DECISIONS.md`. Prefer well-maintained, widely used libraries.
- Never hard-code the room count, player cap, or timers; keep them in config.

---

## 1. SKILLS AND TOOLING MAP

Use these **if the harness has them installed or available as skills/MCP tools**. Exact names vary by harness; if one is missing, **apply the practice manually** as described. Do not abort for a missing skill.

| Area | Skill / tool | Use it for | Fallback if missing |
|---|---|---|---|
| UI/UX | **ui-ux-pro-max** | Generate a complete design system (style, palette, typography, spacing, component states) before writing any UI. Save its output as `design-system/MASTER.md` and treat it as the source of truth. | Hand-write `design-system/MASTER.md` with tokens: palette (light and dark), type scale, spacing scale, radii, shadows, motion durations. |
| UI/UX | **frontend-design** | Avoid generic "template" look; make intentional typography, color, and layout choices; polished empty/loading/error states. | Follow the design system strictly; review each screen for hierarchy and contrast. |
| Planning | **brainstorming / writing-plans** | Before each phase: short design note, then a task plan. | Write a 10-line plan in `PROGRESS.md`. |
| Quality | **test-driven-development** | Game scoring/state machines and protocol validators are test-first. | Write failing test, then implementation. |
| Quality | **systematic-debugging** | Any failing test or flaky realtime behavior: reproduce, isolate, root-cause, then fix. No guess-and-patch. | Same discipline, manually. |
| Quality | **verification-before-completion** | Do not claim done without running the acceptance checks and showing output. | Run every command in the phase's "Verify" block. |
| Quality | **requesting-code-review** | End of every phase: self-review the diff against the phase acceptance list and the Section 0 rules. | Re-read the diff critically. |
| Docs | **Context7 (library docs MCP)** | Look up current API for Socket.IO, Drizzle, Fastify, Vite, Tailwind, Framer Motion, Playwright, etc. Do not rely on memory for APIs. | Read the library's official docs/README in `node_modules`. |
| Browser testing | **Playwright (MCP/skill) / webapp-testing** | Multi-context E2E tests (1 host + N players), screenshots at 360px and 1920px, visual review. | Playwright test runner directly. |
| Accessibility | **axe-core via Playwright** | Automated a11y scan on every major screen. | Manual checklist from Section 4. |
| Security | **security review / OWASP checklist** | Phase P11 hardening pass. | Use the checklist in P11. |
| Load | **Artillery (socket.io engine) or k6** | Load tests with hundreds of bot players. | Custom `socket.io-client` bot script. |

**Skill resolution rule:** at the start of each phase, state in one line which skills you are using and which you are substituting.

---

## 2. LOCKED TECH STACK

Do not substitute without recording a decision in `DECISIONS.md`.

**Monorepo**: `pnpm` workspaces + `turbo`. Node 20 LTS+.

```
party-platform/
├─ apps/
│  ├─ server/        # Fastify + Socket.IO realtime + REST API
│  ├─ web/           # React SPA: /host, /play, /admin routes (PWA)
├─ packages/
│  ├─ protocol/      # Zod schemas, event names, types (shared)
│  ├─ game-engine/   # Pure game logic: modules, scoring, state machines (no I/O)
│  ├─ ui/            # Design system components, tokens (Tailwind preset)
│  └─ config/        # tsconfig, eslint, prettier presets
├─ design-system/MASTER.md
├─ infra/            # docker-compose, nginx, CI
├─ scripts/          # bots, load tests, seeders
├─ PROGRESS.md  DECISIONS.md  RUNBOOK.md
```

| Concern | Choice |
|---|---|
| Server | Fastify + `socket.io` + `@socket.io/redis-adapter` |
| Validation | Zod (shared) |
| DB | PostgreSQL + **Drizzle ORM** + drizzle-kit migrations |
| Cache / room snapshots | Redis (ioredis) |
| Auth (admin) | argon2id password hashing, short-lived JWT access token + httpOnly refresh cookie |
| Player identity | Anonymous; per-room signed **session token** (JWT) issued on join; stored in `sessionStorage` + cookie fallback |
| Frontend | React 18 + Vite + TypeScript, React Router, Zustand (client state), TanStack Query (admin REST) |
| Styling | Tailwind CSS + Radix UI primitives (shadcn-style components in `packages/ui`) |
| Motion | Framer Motion (respect `prefers-reduced-motion`) |
| i18n | `react-i18next`, English + Hindi at launch |
| PWA | `vite-plugin-pwa` (installable controller, offline shell) |
| QR | `qrcode.react` (host), no scanner needed (phone camera opens the URL) |
| Logging | `pino` (structured, redacts tokens) |
| Metrics | `prom-client` at `/metrics` |
| Tests | Vitest (unit/integration), Playwright (E2E), Artillery or custom bots (load) |
| Lint/format | ESLint (typescript-eslint strict), Prettier, `lint-staged` + husky |
| Containers | Docker, `docker compose up` brings the full stack (postgres, redis, server, web via nginx) |
| CI | GitHub Actions: typecheck, lint, unit, integration, E2E, build |

---

## 3. CORE ARCHITECTURE SPEC (referenced by all phases)

### 3.1 Roles
`host` (the display), `facilitator` (control), `player`, `spectator` (read-only view, optional). One room has exactly one active host connection; a reconnecting host reclaims it within a grace window (default 60 s).

### 3.2 Room lifecycle
`created → lobby → in_game(phase…) → between_games → ended`. Rooms have a TTL after `ended` and an idle TTL. A cleanup job removes expired rooms and their Redis keys.

**Room code**: 4 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no ambiguous chars). Collision-check against active rooms. Join URL: `https://<domain>/play?code=XXXX`.

### 3.3 Protocol envelope (all messages)
```ts
// packages/protocol
type Envelope<T extends string, P> = {
  v: 1;                 // protocol version; server rejects unsupported versions with a clear error
  t: T;                 // event type
  opId?: string;        // client-generated UUID for idempotency (intents only)
  payload: P;
};
```
- Server replies to intents with an ack `{ ok: true } | { ok: false, code, message }`.
- Error codes are an enum in `packages/protocol` (e.g. `ROOM_NOT_FOUND`, `ROOM_LOCKED`, `ROOM_FULL`, `NAME_TAKEN`, `NOT_ALLOWED`, `RATE_LIMITED`, `INVALID_PAYLOAD`, `PHASE_MISMATCH`).
- Server-to-client state is sent as **full snapshots at phase boundaries** and **small deltas** inside a phase. Each snapshot has a monotonic `stateVersion`. A client that detects a gap requests a snapshot.

### 3.4 Game module contract (`packages/game-engine`, pure, no I/O)
```ts
interface GameModule<Config, State, Intent> {
  id: GameId;
  validateConfig(raw: unknown): Config;
  init(config: Config, players: PlayerRef[], rng: Rng): State;
  onIntent(state: State, playerId: string, intent: Intent, ctx: { serverTs: number }): Result<State>;
  onTick(state: State, ctx: { now: number }): State;        // timers, phase advance
  onFacilitator(state: State, cmd: FacilitatorCmd): Result<State>;
  hostView(state: State): HostViewModel;                   // what the big screen renders
  playerView(state: State, playerId: string): PlayerViewModel; // what a phone renders
  standings(state: State): Standing[];
}
```
Requirements: deterministic given an injected `Rng` and `now`; serializable state (JSON-safe) so it can be snapshotted to Redis and restored; no `Date.now()` or `Math.random()` inside modules.

### 3.5 Timing fairness
- Every client pings every 3 s; server keeps an EWMA of RTT per socket.
- For speed-scored answers, effective answer time = `serverReceiveTs - rtt/2`, clamped to the question window.
- Server owns all deadlines. Clients render countdowns from a `deadline` plus an offset estimated at join and re-estimated on ping.

### 3.6 Persistence and recovery
- Authoritative room state lives in memory on the owning node. **Snapshot to Redis on every phase transition** (and every N seconds during long phases) with a TTL.
- On server boot, rehydrate non-ended rooms from Redis; reconnecting clients resume.
- Graceful shutdown: stop accepting joins, flush snapshots, tell clients "reconnecting".
- v1 runs one server instance; `docs/SCALING.md` must describe room-affinity sharding (hash on room code at the load balancer, Redis adapter for cross-node emits) for horizontal scale.

### 3.7 Rate limits and abuse controls
Per socket and per IP: join attempts, intents per second per event type, max payload size, max message rate. Free-text goes through a profanity/abuse filter (English + Hinglish word lists, configurable per tenant). Facilitator can kick, mute, ban for the session, and lock the room.

### 3.8 Data model (Postgres/Drizzle)
`tenants(id, name, slug, logo_url, theme_json, plan, created_at)`,
`admin_users(id, tenant_id, email, password_hash, role)`,
`events(id, tenant_id, title, scheduled_at, status, settings_json)`,
`sessions(id, event_id, room_code, started_at, ended_at, games_json)`,
`participants(id, session_id, display_name, team_id, device_hash)`,
`results(id, session_id, game_id, participant_id, score, rank, stats_json)`,
`content_packs(id, tenant_id, game_id, title, visibility)`,
`content_items(id, pack_id, payload_json, sort)`,
`colleague_submissions(id, event_id, token_hash, display_name, facts_json, photo_url, consent_at)`,
`audit_log(id, tenant_id, actor, action, meta_json, at)`.
All tenant-owned tables are filtered by `tenant_id` in a single data-access layer; direct queries elsewhere are forbidden.

---

## 4. QUALITY BARS (apply to every phase)

**Performance (low-end Android on venue Wi-Fi)**
- Player controller JS bundle ≤ 180 KB gzipped initial; route-level code splitting per game.
- No images mid-round; preload game assets in the lobby.
- Tap-to-visual-feedback ≤ 100 ms. 60 fps animations on host; reduce motion when requested.

**Accessibility**
- WCAG 2.2 AA contrast, visible focus, tap targets ≥ 48 px, labels on all inputs.
- Never rely on color alone (answers use color **plus** shape/letter).
- `prefers-reduced-motion` honored; text scalable to 200%; screen-reader announcements for phase changes (`aria-live`).

**Responsiveness**
- Controller: 360 to 430 px wide, portrait first, safe-area insets handled.
- Host: 1280 to 3840 px wide, 16:9 first, readable from 10 m (large type, high contrast).

**Resilience UX**
- Visible connection state, graceful "reconnecting…" overlay, no lost taps (queue intents briefly while offline, with opId dedupe).

---

# PHASE PROMPTS

---

## P0 — Monorepo scaffold and tooling

**Goal:** a clean, buildable monorepo with CI-ready tooling and no feature code.

**Context:** read Sections 0 to 3 first. Create `PROGRESS.md`, `DECISIONS.md`, `RUNBOOK.md`.

**Tasks**
1. Initialize the pnpm + turbo monorepo exactly as in Section 2. Strict TS base config in `packages/config`.
2. ESLint (typescript-eslint strict, import ordering), Prettier, husky + lint-staged, `.editorconfig`.
3. `packages/protocol`, `packages/game-engine`, `packages/ui` as empty-but-building packages with a test passing trivially.
4. `apps/server`: Fastify boots, `/healthz` and `/readyz`, env validation with Zod, pino logger.
5. `apps/web`: Vite React TS app with routes `/`, `/host`, `/play`, `/admin` (placeholders only), Tailwind configured.
6. `infra/docker-compose.yml`: postgres, redis, server, web. `.env.example`.
7. GitHub Actions workflow: install, typecheck, lint, test, build.
8. Write `RUNBOOK.md` (install/run/test/build).

**Acceptance**
- `pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build` all succeed from clean.
- `docker compose up` brings services up; `/healthz` returns 200.

**Verify:** run the commands above and show output summaries. Update `PROGRESS.md`. Commit.

---

## P1 — Protocol package and realtime core

**Goal:** rooms, join, roles, reconnect, heartbeat/RTT, and snapshots, with no game logic yet.

**Tasks**
1. In `packages/protocol`: envelope, error code enum, Zod schemas for: `room.create`, `room.join`, `room.leave`, `room.lock`, `player.kick`, `ping/pong`, `state.snapshot`, `state.delta`, `state.requestSnapshot`, and a generic `game.intent` / `game.facilitator` wrapper. Export inferred types.
2. In `apps/server`: Socket.IO gateway with Redis adapter. Middleware: version check, payload size cap, per-socket rate limiter, structured logging with socket/room ids (never tokens).
3. Room manager: create (unique code, config: max players, name policy), join (name validation + dedupe, team assignment hook), session token issue/verify, reconnect by token (same seat), host reclaim with grace window, kick/ban/lock, idle and ended TTL cleanup.
4. RTT estimator (EWMA) per socket; clock-offset handshake for client countdowns.
5. Snapshot-to-Redis on phase transitions and restore-on-boot; graceful shutdown hook.
6. `opId` dedupe store (bounded LRU per room).
7. Tests: unit (room manager, code generation, name rules, rate limiter, dedupe), integration (spin up server in-process, connect `socket.io-client` bots: join, reconnect with token, kick, lock, host disconnect and reclaim, bad payload rejected without crash, version mismatch error).

**Acceptance**
- 200 bot clients join one room and all receive lobby updates within 1 s on localhost.
- Killing and restarting the server process restores a lobby room from Redis and bots reconnect to the same seats.
- Malformed payload fuzz (1,000 random messages) never crashes the server and increments a rejection metric.

**Verify:** run integration tests and a fuzz script; show results. Update progress; commit.

---

## P2 — Design system and UI foundation (use ui-ux-pro-max)

**Goal:** a distinctive, cohesive design system and base components before any game UI.

**Tasks**
1. **Run the ui-ux-pro-max skill** for this product brief: *"energetic corporate party-game platform; big-screen host display readable from across a room; thumb-friendly mobile controller; tenant-brandable; light/dark; playful but professional."* Persist the result in `design-system/MASTER.md`: style direction, palette (with semantic tokens: bg, surface, text, accent, success, danger, 4 distinct answer colors with paired shapes), typography (display + UI + mono for codes), spacing/radius/shadow/motion scales, and component state rules.
2. Implement tokens in a Tailwind preset in `packages/ui`, driven by CSS variables so a **tenant theme** (primary color, logo, optional font) can override at runtime.
3. Build core components in `packages/ui` with all states (default/hover/focus/active/disabled/loading/error): Button, IconButton, Input, Card, Badge, Avatar (generated from name), Modal/Sheet, Toast, Countdown ring and bar, Leaderboard row (animated rank change), AnswerButton (color + shape + letter), ProgressSteps, ConnectionBanner, EmptyState, Skeleton.
4. Host layout primitives: `HostStage` (16:9 safe area, scales type with viewport), `QRCard`, `PlayerChips` (animated join), `ScoreboardPanel`.
5. Controller layout primitives: `ControllerShell` (safe areas, sticky action zone for thumb reach), `BigTapGrid`, `WaitingScreen`.
6. Storybook (or a `/styleguide` route) showing every component in light/dark and with a sample tenant theme.
7. Motion rules: spring presets, enter/exit patterns, celebratory moments (confetti on podium) that respect reduced motion.
8. i18n scaffolding with EN and HI string files.

**Acceptance**
- Styleguide renders every component in light/dark and with two sample tenant themes without contrast failures (axe clean).
- No raw hex colors outside the token layer (lint rule or grep check).
- Screenshots at 360×800 and 1920×1080 captured and visually reviewed for hierarchy and spacing.

**Verify:** run Playwright screenshots + axe on `/styleguide`. Commit.

---

## P3 — Host and controller shells (lobby, join, facilitator)

**Goal:** the full non-game experience: create room, QR join, lobby, facilitator controls, game picker, between-game leaderboard, final podium.

**Tasks**
1. **Host `/host`**: create room (select tenant theme and event), animated lobby (huge room code, QR, joining players popping in, player count, "lock room"), game queue/picker, "Start" flow, between-game cumulative leaderboard, final podium with confetti and shareable results image (canvas export).
2. **Controller `/play`**: join screen (code from query param or manual entry, display name, avatar pick), waiting room with live player count and fun idle interaction, reconnect overlay, "you're out / kicked" screen, clear error states for `ROOM_NOT_FOUND/LOCKED/FULL/NAME_TAKEN`.
3. **Facilitator controls**: control bar on host and `/play?role=facilitator` (authenticated by a short facilitator PIN shown only on host): start/pause/resume/skip, adjust timers (+/- 10 s), kick/mute/ban, lock room, show/hide leaderboard, end game.
4. Client networking layer: single typed socket service using `packages/protocol`, auto-reconnect with backoff + jitter, intent queue with `opId`, state store (Zustand) applying snapshots/deltas with gap detection.
5. Connection status UI everywhere. Offline shell via PWA.

**Acceptance**
- Playwright E2E: 1 host + 20 players join via QR URL, appear in lobby, one player refreshes and returns to the same seat, one is kicked and sees the kicked screen, room lock blocks a new join.
- Lighthouse PWA/performance on `/play` meets Section 4 budgets on throttled mobile profile.
- Axe clean on host lobby and controller join screens.

**Verify:** run E2E + Lighthouse; show summaries. Commit.

---

## P4 — Game 1: Trivia Blitz

**Goal:** fast, polished speed-trivia with team mode.

**Spec**
- Question types: multiple choice (2 to 4 options), true/false, optional image (host only) and optional explanation shown at reveal.
- Config: question count, per-question timer (5 to 60 s), points base, speed bonus on/off, streak bonus on/off, team mode (sum, average, or best-N), shuffle questions and options.
- Scoring: correct = `base × (0.5 + 0.5 × timeRemainingFraction)` (rounded); streak bonus +10% per consecutive correct up to +50%; wrong or no answer = 0; first answer locks (no changing).
- Phases: `intro → question (timer) → locked → reveal (distribution + correct + fastest correct) → leaderboard (top 10 with animated rank deltas) → next`.
- Host view: question large, timer ring, live "answers received" counter, reveal bar chart, leaderboard with rank-change animation.
- Controller view: big answer buttons (color + shape + letter), instant haptic/visual confirmation, after-reveal personal result (rank, points gained, streak).

**Tasks**
1. Implement `trivia` module in `packages/game-engine` test-first: scoring, streaks, team aggregation, tie-breaks (earlier cumulative answer time wins), phase machine, late join handling (joins mid-game get 0 for past questions).
2. Hook into server game runner (generic runner for all modules: tick loop, intent routing, snapshotting, facilitator commands).
3. Host and controller UIs using P2 components.
4. Content: a seed pack of 30 corporate-safe general-knowledge + India-flavored questions in `scripts/seeds/trivia.json` (valid against schema).

**Acceptance**
- Unit tests ≥ 95% branch coverage on the module.
- E2E: 1 host + 30 players complete a 5-question game; scores on host equal an independent recomputation in the test.
- Load: 500 bot players answer within the window; server p95 intent handling < 50 ms, no dropped answers.

**Verify:** run unit, E2E, and the 500-bot script. Commit.

---

## P5 — Game 2: Bluff

**Goal:** a "fool your colleagues" game (write a fake answer, vote for the real one).

**Spec**
- Each round: host shows a prompt with a blank/obscure fact; every player writes a plausible fake (max 60 chars). Server inserts the real answer, shuffles, and shows all options anonymously; players vote (cannot vote their own; duplicates of the real answer are rejected with a "that's too close to the truth, try again" message).
- Scoring: pick the truth = +1000; each player fooled by your fake = +500 to its author. Lazy/no submission gets an auto-generated placeholder from the pack.
- **Moderation**: free text passes through the abuse filter; facilitator-enabled "review before reveal" queue with approve/replace/remove.
- Phases: `prompt → writing (timer) → voting (timer) → reveal (author reveal one by one with fooled counts) → scores`.
- Anonymity is enforced server-side: `playerView` and `hostView` never contain authorship until reveal.

**Tasks**
1. `bluff` module test-first: normalization (trim, case-fold, Unicode normalize) and near-duplicate detection (edit distance + token overlap) for the truth, vote validation, scoring, ties, auto-fill.
2. UIs: writing screen with live char counter and safe-submission feedback; voting list; reveal animation sequence on host.
3. Seed pack: 20 prompts with true answers (corporate-safe, mix of general and workplace trivia) in `scripts/seeds/bluff.json`.
4. Moderation queue UI on facilitator remote.

**Acceptance**
- Tests prove authorship never leaks before reveal (snapshot tests of both views at each phase).
- Profanity filter test set (EN + Hinglish samples) blocks/masks as configured.
- E2E with 12 players including one that submits an offensive string and one that submits the real answer.

**Verify:** unit + E2E. Commit.

---

## P6 — Game 3: Survey Showdown (Family-Feud-style)

**Goal:** team-vs-team guessing of top survey answers.

**Spec**
- Teams (2 to 4) auto-balanced from the lobby (facilitator can reassign). Each team has a captain (rotating).
- Round: a survey question with 5 to 8 ranked answers (hidden), each with points. **Face-off buzzer**: captains from each team buzz; **server receive time with RTT compensation** decides who answers first. Winning team's captain types guesses; matches reveal answers; **3 strikes** pass control to the other team, who may **steal** with one guess.
- **Matching**: normalize (lowercase, strip punctuation/diacritics), match by exact alias list, then fuzzy (Levenshtein ≤ 1 for ≤ 5 chars, ≤ 2 for longer), and optional facilitator override ("accept as X").
- Teammates can suggest answers to their captain via a lightweight "suggest" intent (shown to the captain's controller, not the host).
- Phases: `question → faceoff → play → steal → reveal_all → score`. Round multipliers in later rounds.

**Tasks**
1. `survey` module test-first (matcher, buzzer arbitration, strikes, steal, multipliers, captain rotation).
2. Host UI: classic board with flip animations, strikes X overlay, team scores. Controller UI: buzzer, captain input, teammate suggestions.
3. Seed pack: 15 survey questions with aliases in `scripts/seeds/survey.json`.
4. Facilitator override control.

**Acceptance**
- Matcher test suite with ≥ 60 cases (typos, plural/singular, Hinglish spellings, near-miss rejects).
- Buzzer tie within 5 ms resolves deterministically and fairly (documented tie-break).
- E2E: 2 teams × 6 players complete a full round including a steal.

**Verify:** unit + E2E. Commit.

---

## P7 — Game 4: Draw & Guess

**Goal:** real-time drawing and guessing at scale.

**Spec**
- Rotating drawer (or teams take turns). Drawer picks 1 of 3 words (server-supplied, difficulty-tiered, corporate-safe). Others type guesses.
- Drawing tools: 8 colors, 3 brush sizes, eraser, undo, clear. Canvas normalized to a 4:3 logical space (coordinates 0 to 1).
- **Stroke streaming**: batch points every ~50 ms as `{strokeId, color, size, points:[[x,y],...]}`; server relays to host and spectators only (not to guessers' controllers by default; guessers watch the host screen). Optional setting to mirror to controllers.
- Late joiners/reconnects get the **stroke history** snapshot.
- **Guessing**: case-insensitive, diacritic-insensitive; "so close!" feedback to the guesser only (edit distance 1); correct guesses are hidden from other guessers' views (no spoilers); partial-word hint reveal over time (letters revealed at 40% and 70% of the timer).
- Scoring: guesser = `500 + 500 × timeRemainingFraction`, drawer = `+100 per correct guess` (cap), no points for drawing nothing (server detects empty/near-empty canvas).
- Anti-abuse: drawer cannot send guesses; guess rate-limited; stroke count and point count capped per round; drawer typing/pasting the word into strokes is not possible because canvas only.

**Tasks**
1. `draw` module test-first (word selection, guess matching, scoring, hints, drawer rotation, empty-canvas rule).
2. Controller drawing canvas: Pointer Events, `touch-action: none`, palm-rejection friendly, smoothing (quadratic curve/Catmull-Rom) and coordinate normalization; test on small screens.
3. Host canvas renderer with incremental stroke replay and efficient redraw (OffscreenCanvas if available).
4. Seed words: 150 words in 3 tiers in `scripts/seeds/draw.json`.

**Acceptance**
- Drawing latency from drawer touch to host render < 300 ms on localhost; bandwidth per active drawer < 20 KB/s.
- Reconnected host reconstructs the exact drawing from the history snapshot (pixel-compare test at fixed size).
- E2E: 1 drawer + 15 guessers across a full round including a "so close" and a correct guess.

**Verify:** unit + E2E + pixel-compare test. Commit.

---

## P8 — Game 5: Guess the Colleague (corporate favorite)

**Goal:** employees submit fun facts beforehand; the room guesses who they belong to.

**Spec**
- **Submission link** per event: tokenized, tenant-scoped URL (`/submit/:token`). Form: display name (first name), 3 fun facts (max 100 chars each), optional photo (with explicit consent checkbox), clear privacy note. Photos are resized and re-encoded client-side (max 800 px, EXIF stripped) and stored server-side with size/type validation.
- Game: for each colleague, reveal facts one at a time (timer); players pick from 4 name options (the right one + 3 distractors from the same event); points decrease as more facts are revealed; optional photo reveal at the end.
- Facilitator can exclude entries; submissions are deletable per person and auto-purged after N days (default 7) from the event end.

**Tasks**
1. `colleague` module test-first (distractor selection avoids duplicates and the answerer's own entry, scoring by facts-revealed, edge cases with < 4 colleagues by padding from a generic name pool).
2. Submission page (mobile first, very friendly), admin view of submissions with approve/remove.
3. Image pipeline with validation, EXIF strip, re-encode, tenant-scoped storage path, signed URLs.
4. Host and controller UIs.

**Acceptance**
- Security tests: wrong token rejected, cross-tenant access impossible, oversized/non-image uploads rejected, EXIF GPS data confirmed stripped in test.
- Purge job test deletes data and files after the retention window.
- E2E: 8 submissions then a full game with 10 players.

**Verify:** unit + security + E2E. Commit.

---

## P9 — Backend API, multi-tenancy, admin dashboard

**Goal:** the business layer: tenants, auth, events, content packs, results, exports.

**Tasks**
1. **Auth**: admin login (argon2id, rate-limited, lockout/backoff), JWT access + httpOnly refresh cookie with rotation, roles `owner` / `facilitator`, password reset flow (email adapter interface with a dev console implementation), audit log entries for sensitive actions.
2. **Tenant layer**: single data-access layer that injects `tenant_id` into all queries; tests prove no cross-tenant reads/writes through any route.
3. **REST API** (Fastify, Zod-validated, OpenAPI generated): tenants/branding, events CRUD, content packs and items CRUD with import/export (CSV/JSON) and schema validation per game, results queries, CSV export.
4. **Admin dashboard `/admin`** (use P2 design system): login, event list/calendar, event wizard (title, date, games and order, per-game config with live validation, pick content packs, branding preview), content pack editor with bulk import and validation errors shown inline, live session monitor (players, current game, kick), results page (leaderboards per game, participation, engagement stats, export CSV/PNG), branding settings (logo upload, color picker with contrast checker that warns on AA failures).
5. Persist session results from the game runner into Postgres at game end (transactional, idempotent).
6. Seed script: demo tenant "Acme Corp" with sample events and all seed content packs.

**Acceptance**
- Integration tests cover auth flows, refresh rotation, tenant isolation (property-style: random cross-tenant ID probes always 404/403), and pack validation.
- A full flow works end to end: admin creates event → host starts from the event → players play 3 games → results appear in admin and export correctly.
- OpenAPI doc is generated and committed; admin UI types derive from it.

**Verify:** run integration + E2E; show the export file sample. Commit.

---

## P10 — Robustness and observability pass

**Goal:** make failure boring.

**Tasks**
1. **Chaos tests** (scripted): kill/restart server mid-game, drop Redis for 10 s, throttle network on 30% of bots (latency 800 ms, 10% loss), disconnect/reconnect storms (all 200 players drop and return within 5 s), host refresh mid-question. The game must continue or recover cleanly; document expected behavior.
2. **Backpressure and fan-out**: confirm per-player payloads are minimal (players receive only their own view); coalesce high-frequency deltas; cap outbound buffer per socket and drop/replace stale deltas rather than queue unbounded.
3. **Graceful degradation**: if Postgres is down, games still run (results are queued and written when it returns); if Redis is down, run in memory with a visible warning in the host's admin panel.
4. **Observability**: `/metrics` with active rooms, sockets, intents/sec by type, rejection counts by code, RTT histogram, snapshot durations, event-loop lag, memory; pino logs with correlation ids; a ready-made Grafana dashboard JSON in `infra/`.
5. **Error boundaries and UX**: React error boundaries per route with recovery actions; user-friendly messages; client-side error reporting hook (pluggable, off by default).
6. **Resource safety**: memory leak check (soak test: 30 min with 300 bots cycling through all games, flat heap), room/timer cleanup verified.
7. **Config hardening**: all limits configurable; sane defaults documented in `RUNBOOK.md`.

**Acceptance**
- Soak test shows stable memory and event-loop lag p99 < 100 ms with 500 bots.
- All chaos scenarios pass their documented expectations.
- No unhandled promise rejections or uncaught exceptions during any test run (process-level handlers fail the test on occurrence).

**Verify:** run chaos and soak scripts, attach metric summaries to `docs/RELIABILITY.md`. Commit.

---

## P11 — Security hardening and compliance basics

**Tasks (OWASP-style checklist, each item verified with a test or a documented check)**
1. **Transport**: HTTPS-only in prod config, HSTS, secure cookies, strict CORS allow-list per environment, WebSocket origin check.
2. **Headers**: CSP (no inline scripts; nonces where needed), X-Content-Type-Options, Referrer-Policy, frame-ancestors (host can be embedded only if tenant allows).
3. **Auth**: brute-force protection, token rotation/revocation, short TTLs, session fixation tests, logout invalidation.
4. **Input**: every REST/socket input Zod-validated; output encoding in all UI paths that render user text (XSS tests with payloads in names, answers, facts, and pack content).
5. **Uploads**: type sniffing (magic bytes), size limits, image re-encode, no SVG, randomized storage names.
6. **Abuse**: join flood protection, per-IP and per-room limits, CAPTCHA hook on repeated failures (adapter, off by default).
7. **Privacy**: data minimization (anonymous players, no tracking by default), retention config (default purge of colleague submissions and per-player data after N days), `DELETE` endpoints, privacy notice screens, audit logs without PII.
8. **Dependencies**: `pnpm audit` in CI, Renovate/Dependabot config, lockfile committed, SBOM generated.
9. Write `docs/SECURITY.md` summarizing controls and residual risks.

**Acceptance:** automated security test suite passes; XSS payload corpus renders inert everywhere; no high/critical audit findings (or documented exceptions).

---

## P12 — Testing suite consolidation and load tooling

**Tasks**
1. **Unit/integration** coverage gates in CI: game-engine ≥ 90% lines overall, ≥ 95% branches on scoring and matching code.
2. **E2E (Playwright)** project with fixtures that spin up 1 host + N players in separate browser contexts, with helpers (`joinRoom`, `playTriviaRound`, etc.). Cover every game's golden path and key failure paths (kick, lock, reconnect, host refresh).
3. **Visual regression** on key host and controller screens at 360×800 and 1920×1080 (committed baselines; tolerance configured).
4. **Accessibility** E2E: axe scan on every major screen state, including dark mode and a tenant theme.
5. **Load tooling**: `scripts/bots` (socket.io-client personas: fast, slow, flaky, malicious) and Artillery scenarios for 100/300/500 players across all games; produce a summary report (p50/p95/p99 latency, error rate, dropped answers).
6. **Cross-device matrix** doc: iOS Safari, Android Chrome, and one low-end Android profile; notes on known quirks (audio unlock, 100vh, pointer events) with the fixes applied.
7. CI pipeline: parallelized, caching, artifacts (screenshots, traces, reports) uploaded on failure.

**Acceptance:** CI green from clean on a fresh clone; load report committed to `docs/LOAD-REPORT.md` showing the 500-player targets met.

---

## P13 — Deployment and delivery

**Tasks**
1. Production Dockerfiles (multi-stage, non-root, healthchecks), `docker-compose.prod.yml`, nginx config (gzip/brotli, caching headers for hashed assets, WebSocket upgrade, sticky routing by room code via `hash $arg_room consistent` when scaling).
2. Env matrix: dev / staging / prod with documented variables; secrets via env only.
3. DB migrations on deploy with rollback notes; backup/restore notes for Postgres.
4. One-command deploy docs for: a single VPS (Docker), and a managed path (Render/Railway/Fly.io for server + managed Postgres/Redis, static web on any CDN).
5. `docs/SCALING.md` (room-affinity sharding plan, Redis adapter, capacity numbers from the load report) and `docs/OPERATIONS.md` (monitoring, alerts, incident playbook for "room stuck", "players can't join", "host lost connection").
6. Final polish pass: review each screen against `design-system/MASTER.md`, remove dead code, finalize `README.md` with screenshots, a 5-minute demo script, and a facilitator quick-start guide.

**Acceptance:** a stranger can clone, run `docker compose up`, open `/admin`, create an event, run a full 5-game session with phones, and see results, following only `README.md`.

---

## P14 (OPTIONAL, GATED) — Karaoke module

> **Do not start until the client confirms a licensed catalog or approves royalty-free/original tracks only.** Build the engine with royalty-free demo tracks; never bundle copyrighted songs or lyrics.

**Goal:** a karaoke game inside the same room system: queue from phones, lyrics on the host screen, optional pitch-based "Battle" scoring.

**Spec**
- **Catalog**: tenant-scoped; track = stems (instrumental, backing vocals, guide vocal) + word-level synced lyrics (LRC-style JSON with word timings) + optional reference pitch contour. Ingest script validates formats and normalizes loudness.
- **Playback (host)**: Web Audio multi-stem sync, **key shift and tempo change** (SoundTouch via AudioWorklet), per-stem gain (guide vocal on/off), lyrics highlighted from the **audio clock** (not timers) with word-level fill.
- **Queue (phones)**: search, add, reorder own songs, singer assignment, fairness rotation across singers (round-robin), facilitator override.
- **Battle scoring (optional per song)**: singer's phone captures mic, pitch detection on-device (McLeod pitch method, e.g. `pitchy`) at ~10 ms hops, RMS gate for silence, octave-folded cents error vs reference, hit if within ±50 cents (configurable ±100), score weighted by note duration, **latency calibration** step (tap/beep test) applied to alignment. Score uploaded as a final number; server sanity-checks plausibility only. Recommend headphones or mic with echo cancellation to avoid speaker bleed.
- Offline-friendly: preload the next two songs while one plays.

**Acceptance**
- Key shift ±6 semitones without tempo change and tempo 0.8x to 1.2x without pitch change; lyric sync drift < 50 ms over a 4-minute track (automated check using a reference click track).
- Queue fairness test: 6 singers with uneven requests are rotated correctly.
- Pitch scoring test using synthetic tones (known cents offsets) matches expected scores within tolerance.

---

## FINAL DEFINITION OF DONE (whole project)

- All phases P0 to P13 complete (P14 only if approved) with acceptance checks demonstrated.
- 5 games playable end to end, each with E2E coverage and seed content.
- 500-player load target met and documented; chaos and soak tests pass.
- Security checklist complete; XSS corpus inert; tenant isolation proven by tests.
- Accessibility (axe) clean on all main screens; performance budgets met on a throttled mobile profile.
- `README.md`, `RUNBOOK.md`, `docs/SCALING.md`, `docs/OPERATIONS.md`, `docs/SECURITY.md`, `docs/RELIABILITY.md`, `docs/LOAD-REPORT.md` all accurate.
- `PROGRESS.md` shows everything `done`; `DECISIONS.md` explains every non-obvious choice.
