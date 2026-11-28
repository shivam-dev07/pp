# DECISIONS

Append-only log. Newest last. Format: date — decision — reason — alternatives rejected.

---

## D-001 — English codebase and documentation; Hindi only as a UI language
**Date:** 2026-11-28
**Decision:** All code, comments, docs and commit messages are English. Hindi ships as an i18n resource file (P2), not as a second codebase language.
**Reason:** Keeps diffs reviewable and matches the locked stack (react-i18next, EN + HI).
**Rejected:** Bilingual comments (noise in review), per-locale docs (drift risk).

## D-002 — Local environment has no Docker, Postgres or Redis
**Date:** 2026-11-28
**Decision:** Every subsystem ships an in-memory fallback that is the default in `NODE_ENV=development/test`; Postgres and Redis become optional until P9 (persistence) and are required in production. The docker-compose stack is authored but its acceptance check is deferred to a Docker-capable host.
**Reason:** The build machine has Node/pnpm/git only. Fake-passing a Docker check is forbidden (Section 0), so it is recorded as unverified rather than claimed.
**Rejected:** Installing Docker/Postgres on this machine (out of scope, needs admin); skipping the compose file entirely (needed for P13).

## D-003 — pnpm 12 build approvals live in `pnpm-workspace.yaml`
**Date:** 2026-11-28
**Decision:** Native build scripts (`esbuild`, `argon2`, `sharp`, `unrs-resolver`) are approved via the `allowBuilds` map in `pnpm-workspace.yaml`; `@parcel/watcher` is denied.
**Reason:** pnpm 12 no longer reads `pnpm.onlyBuiltDependencies` from `package.json` and fails the install on unreviewed build scripts.
**Rejected:** `--ignore-scripts` (breaks esbuild/Vite), per-command `pnpm approve-builds` (not reproducible in CI).

## D-004 — Two TypeScript programs per package: `tsconfig.json` (noEmit) + `tsconfig.build.json`
**Date:** 2026-11-28
**Decision:** Each package's `tsconfig.json` type-checks sources **and** tests with `noEmit` and `rootDir: "."`; `tsconfig.build.json` narrows to `src` and emits to `dist`. `pnpm typecheck` runs the former; `pnpm build` runs the latter.
**Reason:** The typescript-eslint project service attaches each linted file to a single program; a separate `tsconfig.test.json` made `pnpm lint` fail with "file was not found by the project service". One program per package keeps lint, typecheck and tests consistent.
**Rejected:** `projectService.allowDefaultProject` (silently capped), disabling type-aware linting for tests (loses real checks), `rootDir: "."` everywhere (changes published `dist` layout).

## D-005 — `packages/ui` consumes Tailwind as a peer dependency
**Date:** 2026-11-28
**Decision:** `tailwindcss` is a peer + dev dependency of `@party/ui`; the preset compiles to `dist/tailwind-preset.js` and is exported as `@party/ui/tailwind-preset`.
**Reason:** The preset's types come from `tailwindcss`, and apps must control the Tailwind version so utility classes line up with the preset.
**Rejected:** Shipping a `.js` preset without types (no type safety), bundling Tailwind inside `ui` (duplicate runtime).

## D-006 — Compose/nginx/Dockerfiles authored in P0, verified later
**Date:** 2026-11-28
**Decision:** `infra/docker-compose.yml`, `Dockerfile.server`, `Dockerfile.web` and `infra/nginx/default.conf` are part of P0, but the "`docker compose up` brings services up" acceptance check is marked **unverified** and re-run in P13 on a Docker-capable host.
**Reason:** See D-002. The compose topology (healthchecks, dependency ordering, WebSocket upgrade, SPA fallback) is complete so P13 only needs verification and hardening.
**Rejected:** Declaring P0 fully accepted without the check (would be a fake pass).

## D-007 — Display names use Unicode letters + marks, not `\p{L}\p{N}` only
**Date:** 2026-11-28
**Decision:** The name allow-list is `[\p{L}\p{M}\p{N} '._-]`. Combining marks are allowed and duplicate detection folds diacritics.
**Reason:** A test caught that Devanagari names (`राहुल`) were rejected because their vowel signs are combining marks — unacceptable for an India-first launch.
**Rejected:** ASCII-only names (excludes most of the target market), free-form names (XSS/homoglyph/impersonation risk on a shared big screen).

## D-008 — `rankStandings` uses competition ranking with a time tie-break
**Date:** 2026-11-28
**Decision:** Equal scores share a rank (1, 1, 3) and are ordered by cumulative answer time, then player id, so ordering is deterministic.
**Reason:** The spec makes "earlier cumulative answer time" the tie-break; sharing the rank keeps the displayed number honest while the ordering stays stable for animation.
**Rejected:** Dense ranking (1, 2) — hides that two players are level; ordering by name (unfair).

## D-009 — Validation of `opId` requires 8–64 url-safe chars
**Date:** 2026-11-28
**Decision:** Intents carry a client-generated UUID (or any 8–64 char `[A-Za-z0-9_-]`) `opId`; the server dedupes per seat.
**Reason:** Short ids risk collisions across a 500-player room; url-safe charset keeps them safe in logs and keys.
**Rejected:** No minimum (collision-prone), opaque server-generated ids (breaks client retry semantics).

## D-010 — Revoked seat tokens are refused, not downgraded to a fresh join
**Date:** 2026-11-28
**Decision:** A valid, correctly-signed token for this room whose seat no longer exists is answered with `KICKED` (revoked) or `SESSION_EXPIRED` (otherwise) instead of silently creating a new identity under the requested name.
**Reason:** A unit test showed a kicked player could otherwise re-enter immediately by replaying their token with a new display name — a moderation bypass.
**Rejected:** Treating any invalid token as a fresh join (simple, but makes kick/ban advisory only).

## D-011 — `state.delta` carries `room.stateVersion` as a patch
**Date:** 2026-11-28
**Decision:** Every delta includes a `replace` patch for `room.stateVersion` alongside the changed paths; clients treat a delta whose `fromVersion` does not match their held version as a gap and request a snapshot.
**Reason:** Without the version in the patch set, a client that replayed deltas kept a stale version and could never detect a missed frame.
**Rejected:** Relying on the envelope alone (the client applies patches generically), re-sending a full snapshot on every change (500-player rooms would flood the venue Wi-Fi).

## D-012 — Large room deltas fall back to snapshots above 12 KB
**Date:** 2026-11-28
**Decision:** Per-room player lists are diffed as a whole-list replace; a delta larger than 12 KB is replaced by a full `state.snapshot` for that socket.
**Reason:** At 500 players a full list is ~25 KB, and a delta is only worth it when it is meaningfully smaller than the snapshot.
**Rejected:** Per-player fine-grained patches (index-shift bugs when players leave), never falling back (bandwidth blowup).

## D-013 — Session secret: mandatory in production, random per-process in dev/test
**Date:** 2026-11-28
**Decision:** `JWT_SECRET` is required when `NODE_ENV=production`; otherwise the server generates a random secret and logs a warning.
**Reason:** Boot must fail loudly in production, but a developer should not need a secret file to run the stack. The tradeoff (reconnects invalid after a dev restart) is acceptable and is documented in the log line.
**Rejected:** Committing a default secret (leaks into the repo), making the variable mandatory everywhere (blocks `pnpm dev` out of the box).

## D-014 — One metrics registry per app instance
**Date:** 2026-11-28
**Decision:** `createMetrics()` builds a `Registry` per `buildApp` call instead of registering on the prom-client global registry; event-loop lag is sampled via a gauge the app updates.
**Reason:** Integration tests (and any process hosting two app instances) crashed with "metric already registered" — a real limitation for embedded/test usage.
**Rejected:** A `resetMetrics()` test hook (fragile across parallel test files).

## D-015 — Room snapshots persist dirty rooms only, and deletions are queued
**Date:** 2026-11-28
**Decision:** `flushNow()` writes only codes in the dirty set and clears exactly those codes; TTL eviction queues the code in `deletedRooms` so the next flush deletes the stored snapshot.
**Reason:** Two test-caught bugs: clearing all dirty flags dropped concurrent rooms, and a removed room could be resurrected from a stale snapshot after a restart.
**Rejected:** Writing every room on every flush (O(rooms) write amplification), TTL on the Redis key alone (a snapshot can outlive a deliberately ended room on the in-memory store).

## D-016 — `state.requestSnapshot` acknowledges before answering
**Date:** 2026-11-28
**Decision:** The intent sends an ack, then the snapshot; `room.leave` also acks before clearing the seat.
**Reason:** The opId dedupe record can only be written while the caller still has a seat, and clients await acks — both orderings were caught by integration tests hanging.
**Rejected:** Acking after the state change (dedupe record lost), not acking at all (silent client stalls).

## D-017 — Design direction: Vibrant & Block-based
**Date:** 2026-11-28
**Decision:** Adopt the "Vibrant & Block-based" style: bold geometric blocks, high-chroma brand with white contrast, large type, minimal ornament. Recorded with rationale in `design-system/MASTER.md`.
**Reason:** The product is played on a projector at the front of a room, so legibility at distance and instant recognition of answer slots matter more than novelty. Block-based cards also scale cleanly from a 360 px phone to a 1920 px screen.
**Rejected:** 3D/hyperrealism (motion-sickness risk, heavy assets, poor projector contrast), Claymorphism (pastel palette fails contrast on cheap projectors).

## D-018 — All colour lives in a CSS-variable token layer
**Date:** 2026-11-28
**Decision:** `packages/ui/src/tokens.css` is the only place raw hex values are allowed; the Tailwind preset maps names to `var(--token)`. `scripts/check-tokens.mjs` fails the build on any hex elsewhere (CI step added).
**Reason:** Tenant theming and light/dark must both work at runtime with no rebuild. A lint-level guarantee is the only way to stop drift as five games get built on top.
**Rejected:** A JS theme object compiled into Tailwind (needs a rebuild per tenant), runtime inline styles everywhere (defeats Tailwind's familiar utility classes).

## D-019 — Derived "ink" tokens for text on tinted surfaces
**Date:** 2026-11-28
**Decision:** Every tint pair has an explicit ink token: `--brand-ink` on `--brand-soft`, `--answer-{a..d}-ink` on their soft tints, and opaque `--medal-{1..3}` tints. Tenant themes derive `--brand-ink` via `inkOn()`.
**Reason:** The Playwright audit measured real failures the code review missed: `text-brand` on `bg-brand-soft` was 4.24:1, avatar initials 4.4:1, and `color-mix` rank badges 2.68:1. AA is a stated acceptance criterion, so tints may not be generated ad hoc.
**Rejected:** Lowering the audit threshold to the measured values, using `color-mix` with alpha (non-deterministic contrast against whatever sits behind it).

## D-020 — Tenant brand colours are contrast-corrected at resolve time
**Date:** 2026-11-28
**Decision:** `resolveTenantTheme()` darkens a light brand until white text reaches 4.5:1 (light mode) or lifts it toward white against the dark surface (dark mode), then picks black/white as the foreground by relative luminance. Invalid input falls back to the default brand.
**Reason:** Tenants supply arbitrary brand colours (a corporate yellow is a realistic case). Without correction the primary CTA becomes unreadable, and a colour picker bug should never be able to inject a non-colour.
**Rejected:** Trusting tenant input as-is, refusing brand colours that fail contrast (a support burden for every customer).

## D-021 — Answer choices are colour + shape + letter
**Date:** 2026-11-28
**Decision:** `AnswerButton` always renders a shape glyph and the letter, not only a colour fill.
**Reason:** WCAG 1.4.1 requires a non-colour channel; a significant minority of corporate players are colour-blind and projector colour rendition is unpredictable.
**Rejected:** Colour-only slots (fails 1.4.1), letter-only slots (slower to scan from a distance).

## D-022 — Radix primitives over hand-written dialogs and toasts
**Date:** 2026-11-28
**Decision:** `Modal` wraps `@radix-ui/react-dialog`; `Toast` wraps `@radix-ui/react-toast`.
**Reason:** Focus trapping, `Esc`, scroll locking, aria wiring and announcement are exactly the things hand-rolled versions get wrong, and they are the highest-value accessibility wins per line of code.
**Rejected:** Hand-written modal (repeated focus bugs), a larger component library such as MUI/Chakra (theme conflicts with the token layer and a much bigger bundle).

## D-023 — The styleguide is lazy-loaded
**Date:** 2026-11-28
**Decision:** `/styleguide` is a `lazy()` route, excluded from the entry bundle.
**Reason:** It pulled the entry bundle to 111 kB gzip, which matters on the phones and venue wi-fi the product targets. Splitting restored 90.50 kB for players, and the styleguide still ships for design review.
**Rejected:** Bundling it in the entry (worse mobile load time), building it only in dev (stale in production previews and screenshots).

## D-024 — Fonts load from the Google Fonts CSS API via `<link>`
**Date:** 2026-11-28
**Decision:** `index.html` links `Inter`, `JetBrains Mono` and `Noto Sans Devanagari`; no hand-written `@font-face` URLs.
**Reason:** Hand-authored `fonts.gstatic.com` URLs 404'd during the audit. The CSS API negotiates WOFF2 and serves the Devanagari subset for Hindi automatically.
**Rejected:** Self-hosting the woff2 files now (better for venue networks with no internet, but adds a build step and licence review; revisit in P13 as a documented improvement), `@fontsource` packages (three more dependencies to keep in sync).

## D-025 — Playwright `css.postcss` owns the Tailwind pipeline
**Date:** 2026-11-28
**Decision:** Configure Tailwind + autoprefixer in `vite.config.ts` under `css.postcss`, and set `content` to scan `packages/ui/src` as well as the app.
**Reason:** A Vite plugin built by spreading the tailwind PostCSS plugin object silently did nothing — the build emitted `@tailwind` directives verbatim and zero utilities, which nothing caught until CSS was inspected by hand. A named CI-visible pipeline plus a build-size check is the durable fix.
**Rejected:** A separate `postcss.config.mjs` (a second source of truth for the preset), a Vite plugin wrapper (this is the exact failure that was hit).

## D-026 — Screenshot/audit script gates P2, Playwright project lands in P12
**Date:** 2026-11-28
**Decision:** `scripts/screenshot-styleguide.mjs` captures 4 theme variants at 360×800 and 1920×1080 and runs a focused audit (accessible names, 44 px targets, horizontal overflow, WCAG contrast, failed requests). It is run manually in P2 and promoted to a Playwright project with axe in P12.
**Reason:** Page load, token wiring and contrast were all wrong at P2 and no unit test could see it. A script is cheap now and becomes the E2E foundation later.
**Rejected:** Deferring all visual verification to P12 (would have shipped a blank app for six phases), eyeballing screenshots (not reproducible, and the agent cannot view images).

## D-027 — Failed intents are correlated server-side via the socket context
**Date:** 2026-11-29
**Decision:** The gateway records the in-flight `opId` on the socket context before dispatch and `sendError` copies it onto every `error` frame automatically. No handler passes `opId` by hand.
**Reason:** Every rejected intent (locked room, kick, name clash) was silently timing out on the client because `error` frames carried no `opId`, so the 10 s timeout was the first thing the user saw ("the server took too long"). Centralising it means a new handler cannot reintroduce the bug.
**Rejected:** Passing `opId` explicitly at each of the ~18 `sendError` call sites (easy to forget, and the parse/rate-limit paths reject before any handler runs), acking failures on the `ack` channel (breaks the "ack means applied" invariant the idempotency replay depends on).

## D-028 — The browser client does not run the Zod protocol schemas
**Date:** 2026-11-29
**Decision:** Add a Zod-free `@party/protocol/runtime` entry (plus Zod-free `message-types.ts` and `envelope.ts`). The client validates inbound frames with a cheap `isServerMessageType` type guard instead of `parseServerMessage`. The server keeps full Zod validation on every intent.
**Reason:** The schema graph cost 146 kB in the browser bundle (entry 449 kB raw / 142 kB gzip) to validate data from a server the client already trusts, and Lighthouse performance sat at 89 against a 90 floor. Moving to the runtime entry cut the entry to 392 kB raw / 129 kB gzip and lifted performance to 92. Untrusted input still originates only at the server, where validation remains mandatory.
**Rejected:** Bundling Zod and raising the Lighthouse floor (accepts ~13 kB gzip of dead weight on every controller), lazy-loading the validator (the first snapshot would still wait on a second chunk), dropping the inbound check entirely (a malformed frame should surface as an error, not a crash).

## D-029 — `localhost` is banned in proxy targets and test probes
**Date:** 2026-11-29
**Decision:** Vite proxy targets and Node `fetch` probes use `127.0.0.1` / the resolved hostname explicitly; browser-facing test URLs use `localhost`.
**Reason:** On Windows `localhost` resolves to `::1` first while the API binds `0.0.0.0`, so the preview proxy returned 500 on every WebSocket upgrade and Node's `fetch` refused connections to a server that was demonstrably up. Both cost significant debugging time.
**Rejected:** Binding the API to `::` (changes deployment behaviour to satisfy a dev-only quirk), `dns.setDefaultResultOrder('ipv4first')` (a process-global side effect in tests).

## D-030 — E2E suites own their builds, ports and teardown
**Date:** 2026-11-29
**Decision:** Every scripted suite (`e2e-lobby`, `e2e-pwa`, `lighthouse`) rebuilds the web bundle first, runs on dedicated high ports, and kills child **process trees** via `taskkill /T /F` on Windows. `scripts/e2e-stack.mjs` is the shared helper.
**Reason:** Three separate false diagnoses came from stale artifacts: a preview serving an old `dist` made a font fix look ineffective, and orphaned previews held ports so a fresh one silently never bound. The suites must prove they are testing current code.
**Rejected:** Relying on `pnpm build` being run beforehand (it was not, repeatedly), a single shared E2E port (parallel suites collide), `child.kill()` alone (it kills the shell, not the node process, leaving orphans).

## D-031 — Lighthouse 12 has no `pwa` category; installability is asserted by Playwright
**Date:** 2026-11-29
**Decision:** `scripts/lighthouse.mjs` gates performance/accessibility/best-practices only. PWA acceptance is proved by `scripts/e2e-pwa.mjs`, which checks the manifest, real PNG icons, service-worker activation, precache contents, `/api` + `/socket.io` exclusion and an offline reload.
**Reason:** Lighthouse 12 removed the PWA category entirely (it scored 0 and the audits were absent), so a `pwa` threshold would silently pass or fail on nothing. The Playwright suite tests the same properties against real browser behaviour, which is stronger evidence than a Lighthouse score.
**Rejected:** Pinning Lighthouse 11 for its PWA category (older engine, and the checks would still be indirect), shipping a custom PWA audit aggregation (reinvents the Playwright checks already written).

## D-032 — Fonts load non-blocking
**Date:** 2026-11-29
**Decision:** The Google Fonts stylesheet is requested with `media="print"` and flipped to `all` on load, with a `<noscript>` fallback. The system font stack remains the fallback.
**Reason:** The stylesheet was the single largest render-blocking resource on throttled mobile (855 ms wasted). Non-blocking load lets first paint happen immediately and the webfont swap in.
**Rejected:** Self-hosting (deferred to P13, see D-024), `font-display: optional` (would often never show the brand font on a cold venue connection).

## D-033 — One generic game runner, with the module's state type erased at the boundary
**Date:** 2026-11-29
**Decision:** `GameRunner` owns start/tick/intent/facilitator/views/standings for every game, and holds the game module's state as `unknown` through an internal `ErasedModule` interface. Each game ships a thin adapter (`games/adapters/<game>.ts`) that casts the module once, at that boundary, and is the only place the concrete state type appears.
**Reason:** Five games with five bespoke runners would duplicate the reconnect-safe tick loop, RTT compensation, dedupe and view projection — the parts most likely to harbour subtle bugs. Erasing the state in one audited place keeps the runner genuinely reusable while still being strictly typed at every public method. The alternative, generics parameterised over the state type, pushed a type parameter through the whole server for no runtime benefit.
**Rejected:** A generic `GameRunner<S>` (viral type parameter, and the session map would need a union or an existential anyway), per-game runner classes (duplication), storing state as untyped JSON at the module level (would have weakened the engine's own contract).

## D-034 — Starting a game is an HTTP call, not a socket intent
**Date:** 2026-11-29
**Decision:** `POST /api/rooms/:code/games` starts a game, authenticated with the host's `x-session-token`. The socket carries only gameplay intents and facilitator commands.
**Reason:** Starting a game is a one-off, idempotency-sensitive administrative act, not a high-frequency input; HTTP gives clean status codes (401/403/404/409), a natural place for the Fastify body schema, and a plain rate limit. It also keeps the socket protocol smaller, and the room broadcast that follows distributes the result to everyone including the host.
**Rejected:** A `game.start` intent (would need the same auth logic inside the gateway and loses HTTP semantics), letting the facilitator command double as start (conflates starting with controlling, and the game must exist before it can be controlled).

## D-035 — Acks are a separate `ack` event, not a socket.io callback
**Date:** 2026-11-29
**Decision:** The client emits `message` envelopes and the server replies by emitting an `ack` event carrying the same `opId`; failures arrive as `message` frames with `t: 'error'` and the same `opId`.
**Reason:** A socket.io ack callback cannot be replayed for a duplicate `opId` without keeping the callback alive across reconnects, and it cannot be recorded for idempotent replay at all. A first-class `ack` event makes dedupe/replay trivial (the recorded ack is simply re-emitted) and survives a reconnect, because the client matches on `opId` rather than on a local callback identity.
**Rejected:** socket.io callbacks (not replayable, so a reconnect mid-intent either double-applies or hangs), a correlation id inside the payload with no callback (functionally the same as the chosen design but needs an extra envelope field).

## D-036 — A bad game config is a 400, never a 500
**Date:** 2026-11-29
**Decision:** The start-game route wraps `runner.start` in a try/catch and returns `400 INVALID_GAME_CONFIG` when the module's own Zod validation throws.
**Reason:** Found by the P4 acceptance run: `questionTimerSec: 4` violated the module's documented 5 s minimum and the client received a `500` with a Zod stack trace, which reads as a server fault. A caller's invalid input must never be reported as an internal error, and the game module should not have to know about HTTP status codes.
**Rejected:** Duplicating every game's config schema in the route (guaranteed to drift from the module), letting the module return a `Result` from `start` (changes the contract for every game and still needs HTTP mapping here).

## D-037 — One payload build and one diff per broadcast; answer bursts coalesced
**Date:** 2026-11-29
**Decision:** `broadcastSnapshot`/`broadcastGame` build the room payload at most once per role variant (player / elevated) and memoise the delta diff for the four possible (prev, next) variant pairs. Answer intents coalesce into one `broadcastGame` per room per event-loop turn via `setImmediate`; phase transitions still broadcast immediately.
**Reason:** Measured, not assumed. The room projection was rebuilt **per socket**, making a broadcast O(n) work and a 500-seat join storm O(n²): 500 joins took 143 s, and 200 simultaneous answers could not all be acked. Serialising a 500-name roster costs ~73 ms per rebuild. After the change: 500 joins 143 s → 62 s, 100 answers 1838 ms → 102 ms, 400 answers (timing out) → 1504 ms, and 500 bots × 3 questions answered with **zero drops** at a server-side p95 of 10 ms.
**Rejected:** Dropping the per-socket delta baseline and always sending full snapshots (much more bandwidth per frame, worse on phones), debouncing answers on a timer (adds latency to the *last* answer of a burst; `setImmediate` coalesces the burst and costs ~0 ms for a lone answer), moving the fan-out to a worker thread (premature — the coalesced fan-out now fits the budget).

## D-038 — Game-view secrets are revealed by phase, and the timer denominator ships in the view
**Date:** 2026-11-29
**Decision:** Player views carry `correctIndex: null` and no `explanation` until the reveal phase, and `timeRemainingMs` only after reveal. Both views include `windowMs` so client timers have an honest denominator.
**Reason:** A player's device is untrusted, so anything sent early is available to a modified client. `windowMs` is not a secret (the countdown already exposes the remaining time) and without it every client would have to hard-code a duration the config can change. Exposing `timeRemainingMs` only after reveal lets the P4 acceptance test recompute the awarded points from the wire, which is what proves the scoring is honest.
**Rejected:** Sending the full question including the answer and relying on the UI not to render it (trivially bypassed), omitting `windowMs` and deriving the bar's scale from the first observed deadline (wrong whenever the timer is extended).

## D-039 — The 500-bot load run measures the server, not the harness
**Date:** 2026-11-29
**Decision:** `scripts/load-500.mjs` drives 500 real Socket.IO clients from one process at concurrency 10 and asserts the acceptance criterion against the server's own `party_intent_duration_seconds` histogram p95 (< 50 ms). Harness-side round-trip and event-loop lag are printed for context but never asserted.
**Reason:** With 500 bots on one event loop the test process becomes the bottleneck, so client-observed latency mostly describes the harness. Measured: 100 joins take ~1 s at concurrency 10 (p95 146 ms) and also ~1 s at concurrency 100, but the p95 rises to 850 ms — more concurrency bought no throughput, only noise, because both runs are limited by the single process. Asserting harness numbers would have made a healthy server look broken and an overloaded one look fine.
**Rejected:** A k6/artillery profile (needs a real load-generator binary; deferred to P12), many bot processes (defensible, but the server-side histogram is the criterion either way and one process keeps the script dependency-free), asserting client-side p95 (measures the wrong thing).

## D-040 — A late answer is `PHASE_MISMATCH`, not `NOT_ALLOWED`
**Date:** 2026-11-29
**Decision:** When a game module rejects an intent for timing reasons (`WRONG_PHASE`, `PAUSED`), the server maps it to `PHASE_MISMATCH`. Other module rejections keep `NOT_ALLOWED`.
**Reason:** The load run surfaced hundreds of "late answer" errors as `NOT_ALLOWED`, which reads as an authorisation failure and sent the diagnosis down an auth path that was entirely correct. The client also needs to distinguish "you were too slow / it is not open yet" (retryable, show a gentle message) from "you may not do that" (show a permission error).
**Rejected:** Passing the module's own string codes straight onto the wire (leaks internal vocabulary and widens the client's error surface), a single generic error code (loses the distinction that both the UI and the diagnosis depend on).

## D-041 — The trivia acceptance test allows a one-point drift only at a rounding boundary
**Date:** 2026-11-29
**Decision:** `scripts/e2e-trivia.mjs` recomputes every score from the wire, and accepts a per-question gain if it matches either exactly or within a `±25 ms` band around the reported timing, capped at one point of total drift per affected question. The total is still the sum of the *recomputed* points, never the server's own gains.
**Reason:** The server scores with `effectiveTs`, which credits back the player's estimated one-way latency, so the timing it scores with differs from the `timeRemainingMs` it reports by the half-RTT. When the speed term lands exactly on `x.5` (e.g. `947.5 × 1.1 = 1042.25`), a few milliseconds of that difference flips the rounded result by one point. The check failed intermittently for exactly that reason. Verified that the band cannot mask a real bug: with the streak multiplier removed, the recomputation is `948` against the server's `1042`, far outside any band the timing can explain.
**Rejected:** Comparing only the total (loses per-question evidence), dropping the scoring recomputation to a smoke check (it is the main thing that proves the game is honest), widening to a percentage tolerance (a percentage of a large score can hide a whole missing multiplier).