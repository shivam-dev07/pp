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
`GET /api/public/config`, `GET /api/rooms/:code` (read-only room lookup for the join screen).

### Realtime protocol (P1)

The Socket.IO endpoint is `/socket.io`. Every frame is a versioned envelope:

```jsonc
// client -> server
{ "v": 1, "opId": "<8-64 url-safe chars>", "t": "room.join", "payload": { "code": "ABCD", "name": "Riya" } }
// server -> client
{ "v": 1, "t": "state.snapshot", "payload": { "room": {...}, "self": {...}, "game": null, "serverTs": 1700000000000 } }
{ "v": 1, "t": "state.delta",    "payload": { "fromVersion": 7, "toVersion": 8, "patches": [...] } }
{ "v": 1, "t": "error",          "payload": { "code": "ROOM_LOCKED", "message": "...", "fatal": false } }
```

Operational rules that matter when debugging:

- **`opId` is the idempotency key.** Replaying a frame with the same `opId` returns the recorded
  ack and performs nothing. Clients should keep using the same `opId` across retries.
- **Deltas must chain.** A client must treat `fromVersion !== itsVersion` as a gap, then send
  `state.requestSnapshot` with `{ knownVersion }`. Never apply a delta out of order.
- **Every intent gets an ack or an error** (`ack` event with the same `opId`). If you see neither,
  the frame was rejected at the envelope level before dispatch.
- **`fatal: true`** on an error means the socket has been detached from the room (kick, ban,
  version mismatch); the client should re-join from scratch.
- Players never receive `settings.facilitatorPin`; only the host seat and PIN-verified
  facilitators do.

### Room lifecycle and persistence

- Rooms live in memory (`RoomManager`) and are snapshotted to Redis when `REDIS_URL` is set,
  otherwise to an in-memory store with identical semantics.
- Flush cadence: every 5 s for dirty rooms, plus a final flush on `SIGINT`/`SIGTERM`.
- On boot the server restores non-ended rooms. Restored players start **offline** and must
  reconnect with their session token to reoccupy their seat.
- Cleanup: idle rooms after `ROOM_IDLE_TTL_SECONDS`, ended rooms after
  `ROOM_ENDED_TTL_SECONDS`; eviction also deletes the stored snapshot so a restart cannot
  resurrect a dead room.
- If Redis is unreachable at boot the server logs a warning, runs in degraded mode
  (`/readyz` reports `degraded: "redis_unavailable"`) and keeps serving from memory.

### Running a game (P4 onwards)

1. Host opens `/host`, creates a room. The room code and QR are on screen.
2. Players scan the QR (or open `/play` and type the code) and pick a name.
3. The host picks a game in the queue and presses **Start**. That is an HTTP call —
   `POST /api/rooms/:code/games` with the host's session token — and the resulting game view is
   pushed to every seat over the socket, so the host screen switches without a navigation.
4. Gameplay intents go over the socket as `game.intent`; facilitator controls (skip, +30 s, pause,
   end) go as `game.facilitator`.

Operator notes:

- A player who reloads mid-game keeps their seat and their score: the session token restores the
  seat and the next snapshot carries their current view.
- `POST /api/rooms/:code/games` returns `409 GAME_IN_PROGRESS` while a game is running. End the
  current game (or the room) rather than expecting a second start to interrupt it.
- `400 INVALID_GAME_CONFIG` means the config disagreed with the game module's own schema (for trivia
  the question timer is 5–60 s). The response never includes the schema detail, so check the game's
  config module.
- Late answers are rejected as `PHASE_MISMATCH` ("Answers are closed."), not as a permission error.
  If a venue reports "everyone's answers are being refused", check the question timer against how
  long the room actually takes to answer — not the players' permissions.

### Running a Bluff game (P5)

Bluff has a host-controlled beat structure: `prompt → writing → voting → reveal → scores`.

1. The host starts Bluff from the game picker like any other game. Prompts come from
   `scripts/seeds/bluff.json` on the server — the host never types them.
2. **Writing.** Players write a lie for the prompt. Submitting the real answer is refused
   (`TOO_CLOSE`), as is anything over 60 characters (`TOO_LONG`). An offensive answer in the default
   `mask` mode is accepted with the bad word starred out; in `block` mode it is refused. Set the mode
   per game with `moderation: 'off' | 'mask' | 'block'` in the start config.
3. **Voting.** Everyone sees the answers with no author names and picks one. Voting for your own
   answer is refused (`OWN_ANSWER`).
4. **Reveal.** The host steps through answers with **Next round**-style advance
   (`{ cmd: 'override', action: 'revealNext' }`) or lets the reveal sequence run; scoring is 1000 for
   spotting the truth and 500 per person your lie fooled.
5. **Scores**, then the next round or `finished`.

Operator notes:

- Every control the host needs is on the host screen; the wire command behind them is
  `{ cmd: 'override', action: ... }`, validated against a per-game allow-list
  (`revealNext`, `approve`, `remove`, `replace`, `nextRound`). An action from another game is refused
  with `INVALID_PAYLOAD: That action is not available in this game.`
- **Review before reveal** (`reviewBeforeReveal: true`) queues every submission for approve / replace
  / remove before voting opens. Approved and removed answers stay approved and removed when voting
  opens (D-048).
- If voting opens with nobody having submitted, the server auto-fills the round from the prompt's
  placeholders so the game can still be played rather than stalling.
- A host who skips the announcement goes to **writing**, not to voting — skipping the beat never
  discards the round's writing time (D-047).

### Live smoke test

Proves the built server behaves end-to-end (create → join → refresh → kick → lock):

```bash
pnpm --filter @party/server build
NODE_ENV=development PORT=3999 JWT_SECRET=smoke-test-secret-0123456789abcdef \
  node apps/server/dist/index.js &            # or: pnpm --filter @party/server start
node apps/server/test/live-smoke.mjs http://127.0.0.1:3999
```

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
pnpm --filter @party/web test
```

Quality gates used by CI and expected before every commit:

```bash
pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build
# or, with the token check:
pnpm verify
```

### Acceptance suites (start their own servers, then tear them down)

These scripts are self-contained: each rebuilds the web bundle, starts an API server and a `vite
preview` on dedicated high ports, runs real Chromium via Playwright, and kills the whole process
tree on exit (including on failure). Nothing needs to be running beforehand.

```bash
pnpm test:e2e          # 1 host + 20 players, refresh/resume, lock, kick, a11y audit   (~90 s)
pnpm test:pwa          # manifest, icons, service worker, precache, offline reload    (~60 s)
pnpm test:lighthouse   # throttled-mobile performance/a11y/best-practices gate         (~120 s)
pnpm test:trivia       # 1 host + 30 players, 5 questions, scores recomputed independently  (~30 s)
pnpm test:bluff        # 1 host + 12 players, 2 rounds, anonymity + moderation + scores  (~25 s)
pnpm test:survey       # 2 teams x 6 players, a full round with a steal, board secrecy  (~20 s)
pnpm test:draw         # 1 drawer + 15 guessers, stroke fidelity, latency and bandwidth  (~25 s)
pnpm test:colleague    # 8 submissions then a real 10-seat game, EXIF stripped, no leaks  (~90 s)
pnpm test:load         # 500 bots in one room, p95 < 50 ms, zero dropped answers       (~2 min)
pnpm verify:acceptance # build + every suite above
```

`pnpm test:trivia`, `pnpm test:bluff`, `pnpm test:survey`, `pnpm test:draw`, `pnpm test:colleague` and
`pnpm test:load` drive real Socket.IO clients instead of a browser, so they need no Chrome. Each starts
its own server on a dedicated port (trivia 4341, bluff 4342, survey 4343, draw 4344, colleague 4345,
load 4351) and tears it down. Set
`E2E_QUIET=1` to silence the
child-process logs.

The load run is deliberately noisy about what it measures: the pass criterion is the **server's own**
`party_intent_duration_seconds` p95, read from `/metrics`. The client-side round-trip and the test
process's event-loop lag are printed for context only — with 500 sockets on one event loop the
harness is usually the slowest part (D-039).

```bash
# read the same numbers by hand while a room is live
curl -s localhost:3001/metrics | grep party_intent_duration_seconds
```

Artifacts land in `artifacts/` (`lighthouse/play-mobile.report.html`, `pwa/offline-shell.png`,
`styleguide/*.png`). Lighthouse needs a local Chrome; set `CHROME_PATH` if it is not in the default
location.

`pnpm test:e2e` and friends are **not** part of `pnpm verify`: they need browsers installed and take
minutes, so CI runs `verify` on every push and the acceptance suites on demand. Run them before
declaring a phase done.

### Regenerating PWA icons

```bash
pnpm icons      # python scripts/make-icons.py — needs Pillow
```

The icons are committed; this only needs re-running if the brand colour or mark changes.

## Running a Survey Showdown game

Survey Showdown is a Family-Feud-style team game: the host projects the board, captains buzz to take
control, and a team guesses the most popular answers before three strikes hand a one-guess steal to
the other side.

**From the UI:** open `/host`, pick **Survey Showdown**, set team count (2–4) and rounds, then start.
Players join at `/play` and are balanced into teams automatically; the host screen shows the board.

**From the API** (what the acceptance suite does):

```bash
# 1. create a room as host, and keep the session token
curl -s -XPOST localhost:3001/api/rooms -H 'content-type: application/json' \
  -d '{"hostName":"Host"}'
# -> {"roomCode":"ABCD","sessionToken":"...","playerId":"..."}

# 2. players join over Socket.IO with room.join {code, name}

# 3. start the game
curl -s -XPOST localhost:3001/api/rooms/ABCD/games \
  -H "content-type: application/json" -H "x-session-token: <token>" \
  -d '{"gameId":"survey","config":{"teamCount":2,"roundCount":3,"strikes":3}}'

# 4. drive phases: start, then skip through question -> faceoff -> play -> steal -> reveal_all -> score
#    (players act with game.intent: buzz | guess | suggest)
```

Things worth knowing when debugging:

- **Team count is a config, the questions are not.** `questions` is ignored if sent: the server deals
  from `scripts/seeds/survey.json` (D-053). To add content, edit the pack and re-run
  `pnpm --filter @party/game-engine test`.
- **Only the controlling team's captain may guess.** Teammates send `suggest` intents, which appear on
  the captain's phone and nowhere else. A non-captain gets `NOT_YOUR_TURN`, not `NOT_ALLOWED`.
- **The answer matcher is deliberately conservative.** A false accept corrupts the board in a way that
  cannot be undone, so an ambiguous guess is a strike rather than a match. When the matcher is too
  strict, the facilitator has `override {action: "acceptAs", ...}` to hand the points over by hand.
- **The host is not a contestant** (D-054): 12 players and a host is 6 v 6, not 7 v 6.
- **Faceoff ties** rotate on tie wins, so the same captain cannot win every coin flip (D-051).

## Running a Draw & Guess game

Draw & Guess is a party drawing game: one player is handed three words and draws one on their phone,
everyone else guesses from a masked hint, and both the drawer and the fastest guessers score.

**From the UI:** open `/host`, pick **Draw & Guess**, set rounds and the drawing time, then start. The
host screen shows the board; players join at `/play` and one of them is made the drawer automatically.

**From the API** (what the acceptance suite does):

```bash
# 3. start the game
curl -s -XPOST localhost:3001/api/rooms/ABCD/games \
  -H "content-type: application/json" -H "x-session-token: <token>" \
  -d '{"gameId":"draw","config":{"roundCount":3,"drawMs":90000,"wordChoices":3}}'

# 4. the drawer picks a word, then streams strokes, then the host reveals
#    intents: chooseWord | stroke | undo | clear | guess
```

Things worth knowing when debugging:

- **The word pack is the server's, not the room's** (same reasoning as D-053). A `words` array sent in
  the config is ignored; the server deals from `scripts/seeds/draw.json` (150 words, three tiers).
  To add content edit the pack, or regenerate it with `node scripts/build-draw-seed.mjs`.
- **Strokes do not travel in game state.** They are relayed on a separate `stroke` socket event and
  kept in a capped log beside the module (D-058). If a drawing does not appear on the host, watch the
  `stroke` event, not `state.snapshot` — the state deliberately carries only counts.
- **A live stroke op carries only its own batch of points.** Renderers must *append* by `strokeId`,
  not replace, or a stroke draws as several disconnected pieces. `undo` and `clear` arrive as
  tombstones, so a replay from history lands on the same canvas.
- **Coordinates are 0..1 on a 4:3 canvas** (D-057). Nothing is stored in device pixels, which is why a
  reconnect on a different phone still reconstructs the drawing correctly.
- **A correct guess is private.** Other players and the projector see `solvedCount` rise; `solvedNames`
  only appears once the round has left `drawing` (D-060).
- **"So close" is suppressed for words of 3 characters or fewer** (D-059). A one-letter miss on a short
  word is most likely a different word, and a false "close" sends players hunting a fix that does not
  exist. The seed pack also guarantees no two words are one edit apart.
- **A drawer who draws nothing scores nothing.** `finishRound` pays the drawer only when the server's
  own stroke tally says real ink reached the canvas.

## Running a Guess the Colleague game

Guess the Colleague is played in two acts, and the first one happens before anyone opens the game.
**Colleagues fill in a form** through a link; the host approves what came in; then the room plays.

**1. Collect submissions.** On the host screen (`/host`), find **Colleague submissions** in the right
column and press **Create submission link**. The link is copied to the clipboard and shown exactly
once per press; a new press mints a new token and the old link keeps working until it expires
(`DEFAULT_TOKEN_TTL_MS`, 30 days). Share it in the group chat.

Each colleague opens `/submit/<token>` and enters a first name and one to three fun facts. A photo is
opt-in, and **the checkbox gates the file input itself** — with no permission there is no attachment
and no upload (D-063). Photos are shrunk in the browser to 1600 px before they leave the phone, then
the server downscales to 1024 px and re-encodes from scratch, which is what removes EXIF and GPS.

**2. Approve.** Every submission arrives `pending`. Approve the ones you want in the game; **Remove**
deletes the submission and its photo file, permanently. Only approved colleagues become questions
(D-071), so a fact that was meant as a joke to you never becomes a board question.

**3. Play.** Press **Guess the Colleague** on the host screen. The game deals no more rounds than
there are approved colleagues. Start it before that and the server answers `INVALID_GAME_CONFIG` with
a message telling you to approve some first.

Things worth knowing when debugging:

- **A round does not advance itself.** `closeRound` sets `result` with no deadline, because the room
  needs a beat to react to who it was; the host presses on. This is deliberate (D-074) and is why the
  game looks "stuck" on the result screen if nobody advances — it is waiting for you.
- **The whole board is dealt at start**, not per round (D-072). If a colleague is approved *after* the
  game started, they will not appear in it; approve first, then start.
- **The correct answer index is withheld** until a player answers or the round closes (D-037's
  reasoning). If a player asks why all four buttons look the same, that is the answer.
- **Points fall with each clue shown** (D-066). Answering on the first clue is worth `basePoints`;
  waiting for the last is worth `floorPoints`. The curve is linear and there is a test that pins the
  endpoints.
- **Photos require a session to fetch.** A bare `<img src>` will get a 401 — the endpoint needs
  `x-session-token` and `x-room-code`, which is why the host panel fetches the blob with headers and
  renders an object URL. Do not "fix" a broken photo by adding the token to the query string.
- **The roster cache is per-process** (D-070). Running two server instances means an approval on one
  is invisible to the other until it refreshes. Single-instance dev and CI are unaffected; P9 replaces
  this with Postgres.

**Where the data lives.** Submissions are a JSON file and the photos are blobs held in the process.
Set `COLLEAGUE_DATA_DIR` to put the JSON somewhere explicit; without it the store is in memory and
everything is gone on restart. `PURGE_COLLEAGUE_DAYS` (default 7) sets the retention window that
`purgeBefore` enforces — the caller deletes the returned photo keys.

**Running the check:**

```bash
pnpm test:colleague    # 52 checks, port 4345: 8 submissions, then a real 10-seat game
```

## Running the admin

The admin is a separate application at `/admin` in the same web build. It needs a database; the
realtime game does not (D-088).

**1. Start with a database.**

```bash
pnpm --filter @party/server build        # the seed and the E2E import from dist/
pnpm seed:demo                           # Acme Corp, four packs, three events
```

The seed prints the workspace slug, an email and a generated password. It is safe to re-run: each run
makes a new tenant (`acme`, `acme-2`, ...) rather than a silent no-op (D-087). Pass `SEED_DB_PATH` and
`SEED_PASSWORD` to control where it writes and what the password is.

**2. Run the two processes.**

```bash
pnpm --filter @party/server dev          # API on 4000
pnpm --filter @party/web dev             # web on 5173, proxying the API
```

Set `VITE_API_URL` if the API is not on `http://localhost:4000`; a production build served by the
server uses the same origin with no variable at all.

**3. Sign in** at `http://localhost:5173/admin` with the workspace slug, email and password from step 1.

Things worth knowing when debugging:

- **The session is two tokens.** A 15-minute access token in memory plus an httpOnly refresh cookie
  scoped to `/api/auth` (D-082). A `401` mid-session is almost always expiry; the client refreshes once
  and replays (D-090). If you see a `401` on `/api/auth/me` in the console on load, that is the
  provider checking before it knows whether a session exists — it is expected.
- **A refresh token is single-use.** Using one twice revokes every token in the family, which is the
  correct response to a stolen token but also what you will see if you replay a refresh by hand in
  DevTools. Sign in again; there is no way to un-revoke.
- **Login failures are deliberately indistinguishable** (D-079): wrong password, unknown email and
  unknown workspace all give the same message, in the same time. Do not "improve" the error.
- **Lockout is real.** Five failures locks the account for 30 s, doubling to 15 minutes (D-080). If you
  are locked out testing, use a different account or wait; there is no admin override.
- **Another tenant's resource is a `404`, not a `403`** (D-085). If a customer reports "that event
  vanished", check which workspace they are signed into first — the answer is usually that the event
  belongs to a different one, and the API will not tell them it exists.
- **Content packs can only be deleted when `source = 'custom'`.** Built-in seed packs are read-only by
  design; clone one to edit it.
- **CSV import replaces every item.** It is not a merge. Export first if you are unsure.
- **The wizard's bounds are a copy** (D-091). If a field accepts a value the server then rejects, the
  server is right and the copy in `event-wizard-screen.tsx` has drifted from the engine.

**Where the data lives.** PGlite writes to `PGLITE_DIR` (default `.pglite/dev`, git-ignored). Delete
the directory to start over; there are no migrations to reverse and nothing else references it.

**Running the checks:**

```bash
pnpm test:admin         # 25 checks: API, CSV round trip, real room with 4 players, results, exports
pnpm test:admin:ui      # 21 checks: signs in through the form, walks every screen, audits a11y
```

Either one needs a built server. `test:admin:ui` additionally needs the two dev servers above running
(with a seeded database) — it does not start them itself, so that a failure is never ambiguous
between "the app is broken" and "the harness could not boot".

## Reading application logs

Pino writes one JSON object per line. The fields that matter during an incident:

| Field | Meaning |
|---|---|
| `level` | 10 trace, 20 debug, 30 info, 40 warn, 50 error, 60 fatal |
| `roomCode` | Present on anything scoped to a room; it is what a customer will quote at you |
| `tenantId` | Present on anything scoped to a tenant |
| `err` | Serialised error, including the stack |

Redaction is configured in `config/logger.ts`; tokens, passwords and cookies are replaced before they
are written. If you need a value that is redacted to debug something, reproduce it locally rather than
widening the redaction list.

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
| `COLLEAGUE_DATA_DIR` | unset (in-memory) | directory for the submission JSON store; without it submissions do not survive a restart |
| `JWT_SECRET` | — | 32+ chars; required in production |
| `PUBLIC_WEB_URL` | http://localhost:5173 | base URL used in password-reset links |
| `EMAIL_ADAPTER` | `console` | `console` logs reset links; `memory` keeps them for tests |
| `DATABASE_URL` | unset | parsed and validated but not yet used; the `pg` pool that replaces PGlite arrives in P13 |

## Repository layout

```
apps/server      Fastify + Socket.IO + REST
apps/web         React SPA (/host, /play, /admin)
packages/protocol      Zod schemas, envelope, error codes (shared)
packages/game-engine   pure game modules (no I/O)
packages/ui            design-system components + Tailwind preset
packages/config        shared tsconfig / eslint presets
infra/           compose, Dockerfiles, nginx
scripts/         token purity check, styleguide screenshots, bots, seeds, load tests
```

## Design system

The whole UI is driven by CSS variables in `packages/ui/src/tokens.css`. Anything visual should be
changed there or in the Tailwind preset — never by dropping a hex value into a component.

| Task | Command |
|---|---|
| See every component in light/dark and two tenant themes | `pnpm --filter @party/web dev` → <http://localhost:5173/styleguide> |
| Verify no raw hex colours leaked into components | `pnpm check:tokens` |
| Regenerate screenshots + run the visual/a11y audit | `pnpm --filter @party/web build && pnpm --filter @party/web preview` then `node scripts/screenshot-styleguide.mjs http://127.0.0.1:4173` |
| Run the whole quality gate at once | `pnpm verify` |

Screenshots land in `artifacts/styleguide/` (360×800 phone and 1920×1080 host, light/dark, three
tenant themes). The audit fails on: unnamed controls, tap targets under 44 px, horizontal overflow,
text under its WCAG contrast threshold, or any failed network request.

### Theming a tenant

```ts
import { applyTenantTheme } from '@party/ui';

applyTenantTheme(
  { slug: 'acme', name: 'Acme', primaryColor: '#ffd400', accentColor: '#ff7a00' },
  'light', // or 'dark'
);
```

`primaryColor` is corrected automatically so button labels stay legible — a bright yellow tenant
gets a darkened brand plus a dark foreground rather than unreadable white-on-yellow text.

## Reliability, observability and limits (P10)

Evidence for everything in this section — including the expected behaviour under each failure and the
measured numbers — lives in [`docs/RELIABILITY.md`](docs/RELIABILITY.md).

### Running the reliability suites

```bash
pnpm verify:reliability   # build, then chaos and soak
pnpm test:chaos           # ~4 min, 29 checks
pnpm test:soak            # 30 min, 300 bots
```

Both are also runnable individually and take a filter or overrides:

```bash
node scripts/chaos.mjs reconnect host-refresh   # only scenarios whose names match
SOAK_MINUTES=2 SOAK_BOTS=20 SOAK_ROUND_MINUTES=0.05 SOAK_SAMPLE_SECONDS=12 node scripts/soak.mjs
```

The soak spawns the server as a **child process** rather than running it in-process. That is
deliberate: when the chaos suite runs the server in-process with 200 client sockets, the event-loop lag
sampler measures the test's own work as well as the server's, and the server looks like it is stalling
when it is idle.

Never shorten `SOAK_MINUTES` below about 5 and call it evidence of flat memory — there are too few
post-warm-up samples to distinguish a trend from noise. Short runs are for smoke-testing the script.

### Metrics and the dashboard

`GET /metrics` (Prometheus format). The ready-made dashboard is `infra/grafana/dashboard.json`; import
it into Grafana 10+ and point it at a Prometheus scraping the server. See
[`docs/RELIABILITY.md`](docs/RELIABILITY.md) §4 for the full metric list.

Two things worth knowing when reading it:

- **`party_players_connected` vs `party_sockets_active`** should track each other. A widening gap means
  sockets are connected but not seated.
- **`party_outbound_coalesced_total`** counts room-state frames *replaced* because a socket's buffer was
  over its high-water mark. A brief non-zero value is a slow client and is healthy; a sustained one
  means the server is producing state faster than the network can carry.

### Configurable limits

Every limit is an environment variable. Defaults are chosen for a single-room party and are safe to
leave alone; change them when the deployment differs.

| Variable | Default | What it controls |
| --- | --- | --- |
| `ROOM_MAX_PLAYERS` | `500` | Seats per room. |
| `ROOM_IDLE_TTL_SECONDS` | `10800` (3 h) | How long a quiet room survives. This is what lets a player rejoin after a wifi drop. |
| `ROOM_ENDED_TTL_SECONDS` | `1800` (30 min) | How long a finished room survives. |
| `ROOM_CLEANUP_INTERVAL_SECONDS` | `30` | How often the expired-room sweep runs. Shorten to verify cleanup. |
| `RATE_LIMIT_INTENTS_PER_SECOND` | `20` | Per-socket intent budget. |
| `RATE_LIMIT_JOINS_PER_MINUTE` | `600` | Joins per **room** per source address. Deliberately high: a venue NATs hundreds of guests to one address. |
| `RATE_LIMIT_ROOMS_PER_MINUTE` | `120` | Room creations per source address. Separate from joins because one host creates one room. |
| `RATE_LIMIT_GAME_STARTS_PER_MINUTE` | `300` | `POST /api/rooms/:code/games` per source address. |
| `MAX_MESSAGE_BYTES` | `262144` | Largest accepted client frame. |
| `OUTBOUND_HIGH_WATER_BYTES` | `262144` | Per-socket buffer above which room-state frames are coalesced instead of queued. |
| `SHUTDOWN_GRACE_SECONDS` | `15` | Time allowed for a clean shutdown. |
| `RESULT_RETRY_QUEUE_MAX` | `1000` | Failed result writes held in memory while the database is down. |
| `RESULT_RETRY_BASE_DELAY_MS` | `500` | First retry delay for a queued result write. |
| `RESULT_RETRY_MAX_DELAY_MS` | `30000` | Backoff ceiling for a queued result write. |

The rate limits are per source **address** as reported by Fastify (`request.ip`). Behind a reverse
proxy this is the proxy's address unless forwarded headers are trusted, so a proxy deployment must
configure that or every client shares one budget — see `infra/nginx/default.conf`.

### What happens when a dependency is down

- **Redis / snapshot store down.** Rooms run in memory. `/readyz` and `/api/public/config` report
  `degraded: "redis_unavailable"`, and the host screen polls that endpoint to show a visible warning.
  Games continue; a *process restart* while Redis is down loses the rooms.
- **Postgres down.** Games continue. A finished game's result is queued in memory and retried with
  exponential backoff; it is written when the database returns. The queue is capped and logs at error
  level if it has to drop. If the process dies while writes are queued, they are lost — there is no
  durable outbox.

### Shutdown

`app.close()` disconnects clients and closes idle connections from a `preClose` hook. Without that it
hung until every client left, which under `docker stop` meant waiting out `SHUTDOWN_GRACE_SECONDS` and
then being killed. If shutdown appears to hang, check that hook is still registered in
`apps/server/src/app.ts`.

## Security checks (P11)

docs/SECURITY.md has the full inventory and the residual-risk list. The checks to run:

`ash
node scripts/xss.mjs     # 20 checks: the payload corpus, and the no-raw-HTML scan
`

Extend the corpus when a new user-visible text field appears. It is a list of payloads rather than a
list of fields on purpose: a new field is covered by routing it through the same helper.

### Deploying

The product is deployed on a real host. Two processes and a tunnel:

`ash
sh /data/home/start.sh                     # game server on 4000, gateway on 8080
tailscale funnel --bg 8080                 # public HTTPS in front of the gateway
`

scripts/serve.mjs is the gateway: it serves pps/web/dist and proxies /api/*, /socket.io/* and
/metrics to the server, so everything is one origin. It applies the CSP and the other headers.
Docker Compose uses nginx instead.

Redeploying from a commit:

`ash
cd /data/home/app && git pull && pnpm build && sh /data/home/start.sh
`

### Reading the load numbers

Run the load suites on the deployed host, not on a development machine. On a 4-core laptop the
200-client storm and the 300-bot soak compete with the server for cores and report 3-20x worse
numbers than the same code produces on a quiet host:

| | Laptop | Deployed host |
| --- | --- | --- |
| 200 players return | 8,172 ms | **119 ms** |
| Loop lag after the storm | 240 ms | **27 ms** |
| 300-bot soak, lag p99 | 160-625 ms | **8-37 ms** |

## Load and deployment checks (P12, P13)

### Running the load tool

```bash
BASE=http://127.0.0.1:4000 pnpm test:load 100 300 500    # against a running server
pnpm test:load 100                                        # spawns its own on :4391
```

It reports per-percentile intent latency per game, the server's own event-loop lag from `/metrics`, and
the error/drop counts. `test:load:ramp` is the separate fixed 500-bot ramp from P10.

**Read the numbers from the deployed host.** On a laptop sharing cores with the server, the same
500-player run reported a p50 of 2,366 ms; on the host it is 150 ms.

### Docker Compose (the reference deployment)

```bash
cd infra
JWT_SECRET=... PUBLIC_WEB_URL=https://party.example.com CORS_ORIGINS=https://party.example.com \
  docker compose -p party up -d --build
docker compose -p party ps          # postgres, redis, server healthy
curl -f http://localhost:8080/healthz
```

This was verified end to end on a real host: both images built, four containers healthy, and the full
30-player trivia suite played through nginx. Full detail in `docs/DEPLOYMENT.md`.

Tear down without losing data: `docker compose -p party down`. Adding `-v` deletes the Postgres volume —
that is the difference between restarting and destroying the database.

### Backups

```bash
docker compose -p party exec -T postgres pg_dump -U party -Fc party > backup-$(date +%F).dump
```

A backup that has never been restored is not a backup. Restore into a scratch database and run the
server test suite against it before trusting it.

### Seeding

`node scripts/seed-demo.mjs` creates a demo tenant with a printed password. It refuses to run when
`NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=1` is also set.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ERR_PNPM_IGNORED_BUILDS` | Approve the named package in `pnpm-workspace.yaml` → `allowBuilds`. Never use `--ignore-scripts`. |
| `eslint: file was not found by the project service` | The file is outside the package's `tsconfig.json`. Add it to `include` (test files are already included; keep `rootDir: "."`). |
| `/readyz` returns 503 | Server is still probing dependencies; readiness flips after boot completes. |
| `/readyz` shows `degraded: "redis_unavailable"` | Redis was unreachable at boot; the server is running on in-memory snapshots (reconnects survive, full restarts do not). Start Redis and restart if persistence is required. |
| Clients stop updating but stay connected | The client missed a delta. It must compare `fromVersion` with its held version and send `state.requestSnapshot`. Check the browser console for gap warnings. |
| A player is stuck as "offline" after refreshing | The session token is expired (`SESSION_TOKEN_TTL_HOURS`) or was signed by a different `JWT_SECRET` (a dev restart regenerates it). Re-join by name. |
| A kicked player claims they could rejoin | They must be resuming a **revoked** seat — that is refused with `KICKED`. If they joined with a new name, ban instead of kick (`player.ban`). |
| `A metric with the name ... has already been registered` | Something is using the prom-client global registry. Use `createMetrics()` per app instance (DECISIONS D-014). |
| Tailwind utilities missing / styles look unstyled | The CSS pipeline is not running. Check `apps/web/vite.config.ts` still has `css.postcss` with tailwind, and that `content` includes `../../packages/ui/src/**/*.{ts,tsx}`. A build whose CSS is ~4 kB instead of ~27 kB means Tailwind did not run (DECISIONS D-025). |
| "useRoutes() may be used only in the context of a <Router>" | The app is missing `<BrowserRouter>` in `main.tsx`. |
| A component renders but text is invisible on a tinted background | Use the ink token (`text-brand-ink`, `text-answer-a-ink`) rather than the fill token on a soft tint (DECISIONS D-019). |
| Hindi text renders in a serif fallback | The Google Fonts stylesheet is blocked or offline; `Noto Sans Devanagari` is in the font stack but must be reachable. |
| Port in use | Set `PORT` / `SERVER_PORT` / `WEB_PORT` in `.env`. |
| **Nothing answers on a preview port, but vite printed "Local: http://localhost:PORT"** | The banner prints *before* the listen callback resolves, so a banner is not proof the server is up. Confirm with `Get-NetTCPConnection -LocalPort PORT -State Listen` (Windows) or `ss -ltn`. If it never binds, kill leftover node processes and **use a different port** — Windows can refuse a port in a way that produces no error on stderr. |
| **`fetch failed` to a server you can see running** | `localhost` resolving to `::1` while the server binds `0.0.0.0`. Use `127.0.0.1` in proxy targets and Node-side probes (DECISIONS D-029). |
| **A fix appears to have no effect** | You are probably testing a stale build. `vite preview` serves whatever is in `dist/`; every acceptance script rebuilds first for this reason (DECISIONS D-030). Check `apps/web/dist/index.html` for the change before re-debugging. |
| **E2E suite hangs on startup, then times out** | Orphaned children from a previous crashed run hold the port. Kill stray node processes: `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` then `Stop-Process`. |
| An intent spins until "took too long" | The error frame lost its `opId`. Every rejection should carry it automatically via the socket context (DECISIONS D-027); check `sendError` in `realtime/gateway.ts`. |
| Web bundle size jumps | Something started importing from the `@party/protocol` root instead of `@party/protocol/runtime`, pulling Zod (~146 kB) back in. Check with `node scripts/bundle-report.mjs`. |

## Commit hygiene

Pre-commit runs `lint-staged` (Prettier + ESLint on changed files). Keep commits small and
single-concern; update `PROGRESS.md` at the end of every phase.
