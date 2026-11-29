# DECISIONS

Append-only log. Newest last. Format: date â€” decision â€” reason â€” alternatives rejected.

---

## D-001 â€” English codebase and documentation; Hindi only as a UI language
**Date:** 2026-11-28
**Decision:** All code, comments, docs and commit messages are English. Hindi ships as an i18n resource file (P2), not as a second codebase language.
**Reason:** Keeps diffs reviewable and matches the locked stack (react-i18next, EN + HI).
**Rejected:** Bilingual comments (noise in review), per-locale docs (drift risk).

## D-002 â€” Local environment has no Docker, Postgres or Redis
**Date:** 2026-11-28
**Decision:** Every subsystem ships an in-memory fallback that is the default in `NODE_ENV=development/test`; Postgres and Redis become optional until P9 (persistence) and are required in production. The docker-compose stack is authored but its acceptance check is deferred to a Docker-capable host.
**Reason:** The build machine has Node/pnpm/git only. Fake-passing a Docker check is forbidden (Section 0), so it is recorded as unverified rather than claimed.
**Rejected:** Installing Docker/Postgres on this machine (out of scope, needs admin); skipping the compose file entirely (needed for P13).

## D-003 â€” pnpm 12 build approvals live in `pnpm-workspace.yaml`
**Date:** 2026-11-28
**Decision:** Native build scripts (`esbuild`, `argon2`, `sharp`, `unrs-resolver`) are approved via the `allowBuilds` map in `pnpm-workspace.yaml`; `@parcel/watcher` is denied.
**Reason:** pnpm 12 no longer reads `pnpm.onlyBuiltDependencies` from `package.json` and fails the install on unreviewed build scripts.
**Rejected:** `--ignore-scripts` (breaks esbuild/Vite), per-command `pnpm approve-builds` (not reproducible in CI).

## D-004 â€” Two TypeScript programs per package: `tsconfig.json` (noEmit) + `tsconfig.build.json`
**Date:** 2026-11-28
**Decision:** Each package's `tsconfig.json` type-checks sources **and** tests with `noEmit` and `rootDir: "."`; `tsconfig.build.json` narrows to `src` and emits to `dist`. `pnpm typecheck` runs the former; `pnpm build` runs the latter.
**Reason:** The typescript-eslint project service attaches each linted file to a single program; a separate `tsconfig.test.json` made `pnpm lint` fail with "file was not found by the project service". One program per package keeps lint, typecheck and tests consistent.
**Rejected:** `projectService.allowDefaultProject` (silently capped), disabling type-aware linting for tests (loses real checks), `rootDir: "."` everywhere (changes published `dist` layout).

## D-005 â€” `packages/ui` consumes Tailwind as a peer dependency
**Date:** 2026-11-28
**Decision:** `tailwindcss` is a peer + dev dependency of `@party/ui`; the preset compiles to `dist/tailwind-preset.js` and is exported as `@party/ui/tailwind-preset`.
**Reason:** The preset's types come from `tailwindcss`, and apps must control the Tailwind version so utility classes line up with the preset.
**Rejected:** Shipping a `.js` preset without types (no type safety), bundling Tailwind inside `ui` (duplicate runtime).

## D-006 â€” Compose/nginx/Dockerfiles authored in P0, verified later
**Date:** 2026-11-28
**Decision:** `infra/docker-compose.yml`, `Dockerfile.server`, `Dockerfile.web` and `infra/nginx/default.conf` are part of P0, but the "`docker compose up` brings services up" acceptance check is marked **unverified** and re-run in P13 on a Docker-capable host.
**Reason:** See D-002. The compose topology (healthchecks, dependency ordering, WebSocket upgrade, SPA fallback) is complete so P13 only needs verification and hardening.
**Rejected:** Declaring P0 fully accepted without the check (would be a fake pass).

## D-007 â€” Display names use Unicode letters + marks, not `\p{L}\p{N}` only
**Date:** 2026-11-28
**Decision:** The name allow-list is `[\p{L}\p{M}\p{N} '._-]`. Combining marks are allowed and duplicate detection folds diacritics.
**Reason:** A test caught that Devanagari names (`à¤°à¤¾à¤¹à¥à¤²`) were rejected because their vowel signs are combining marks â€” unacceptable for an India-first launch.
**Rejected:** ASCII-only names (excludes most of the target market), free-form names (XSS/homoglyph/impersonation risk on a shared big screen).

## D-008 â€” `rankStandings` uses competition ranking with a time tie-break
**Date:** 2026-11-28
**Decision:** Equal scores share a rank (1, 1, 3) and are ordered by cumulative answer time, then player id, so ordering is deterministic.
**Reason:** The spec makes "earlier cumulative answer time" the tie-break; sharing the rank keeps the displayed number honest while the ordering stays stable for animation.
**Rejected:** Dense ranking (1, 2) â€” hides that two players are level; ordering by name (unfair).

## D-009 â€” Validation of `opId` requires 8â€“64 url-safe chars
**Date:** 2026-11-28
**Decision:** Intents carry a client-generated UUID (or any 8â€“64 char `[A-Za-z0-9_-]`) `opId`; the server dedupes per seat.
**Reason:** Short ids risk collisions across a 500-player room; url-safe charset keeps them safe in logs and keys.
**Rejected:** No minimum (collision-prone), opaque server-generated ids (breaks client retry semantics).

## D-010 â€” Revoked seat tokens are refused, not downgraded to a fresh join
**Date:** 2026-11-28
**Decision:** A valid, correctly-signed token for this room whose seat no longer exists is answered with `KICKED` (revoked) or `SESSION_EXPIRED` (otherwise) instead of silently creating a new identity under the requested name.
**Reason:** A unit test showed a kicked player could otherwise re-enter immediately by replaying their token with a new display name â€” a moderation bypass.
**Rejected:** Treating any invalid token as a fresh join (simple, but makes kick/ban advisory only).

## D-011 â€” `state.delta` carries `room.stateVersion` as a patch
**Date:** 2026-11-28
**Decision:** Every delta includes a `replace` patch for `room.stateVersion` alongside the changed paths; clients treat a delta whose `fromVersion` does not match their held version as a gap and request a snapshot.
**Reason:** Without the version in the patch set, a client that replayed deltas kept a stale version and could never detect a missed frame.
**Rejected:** Relying on the envelope alone (the client applies patches generically), re-sending a full snapshot on every change (500-player rooms would flood the venue Wi-Fi).

## D-012 â€” Large room deltas fall back to snapshots above 12 KB
**Date:** 2026-11-28
**Decision:** Per-room player lists are diffed as a whole-list replace; a delta larger than 12 KB is replaced by a full `state.snapshot` for that socket.
**Reason:** At 500 players a full list is ~25 KB, and a delta is only worth it when it is meaningfully smaller than the snapshot.
**Rejected:** Per-player fine-grained patches (index-shift bugs when players leave), never falling back (bandwidth blowup).

## D-013 â€” Session secret: mandatory in production, random per-process in dev/test
**Date:** 2026-11-28
**Decision:** `JWT_SECRET` is required when `NODE_ENV=production`; otherwise the server generates a random secret and logs a warning.
**Reason:** Boot must fail loudly in production, but a developer should not need a secret file to run the stack. The tradeoff (reconnects invalid after a dev restart) is acceptable and is documented in the log line.
**Rejected:** Committing a default secret (leaks into the repo), making the variable mandatory everywhere (blocks `pnpm dev` out of the box).

## D-014 â€” One metrics registry per app instance
**Date:** 2026-11-28
**Decision:** `createMetrics()` builds a `Registry` per `buildApp` call instead of registering on the prom-client global registry; event-loop lag is sampled via a gauge the app updates.
**Reason:** Integration tests (and any process hosting two app instances) crashed with "metric already registered" â€” a real limitation for embedded/test usage.
**Rejected:** A `resetMetrics()` test hook (fragile across parallel test files).

## D-015 â€” Room snapshots persist dirty rooms only, and deletions are queued
**Date:** 2026-11-28
**Decision:** `flushNow()` writes only codes in the dirty set and clears exactly those codes; TTL eviction queues the code in `deletedRooms` so the next flush deletes the stored snapshot.
**Reason:** Two test-caught bugs: clearing all dirty flags dropped concurrent rooms, and a removed room could be resurrected from a stale snapshot after a restart.
**Rejected:** Writing every room on every flush (O(rooms) write amplification), TTL on the Redis key alone (a snapshot can outlive a deliberately ended room on the in-memory store).

## D-016 â€” `state.requestSnapshot` acknowledges before answering
**Date:** 2026-11-28
**Decision:** The intent sends an ack, then the snapshot; `room.leave` also acks before clearing the seat.
**Reason:** The opId dedupe record can only be written while the caller still has a seat, and clients await acks â€” both orderings were caught by integration tests hanging.
**Rejected:** Acking after the state change (dedupe record lost), not acking at all (silent client stalls).

## D-017 â€” Design direction: Vibrant & Block-based
**Date:** 2026-11-28
**Decision:** Adopt the "Vibrant & Block-based" style: bold geometric blocks, high-chroma brand with white contrast, large type, minimal ornament. Recorded with rationale in `design-system/MASTER.md`.
**Reason:** The product is played on a projector at the front of a room, so legibility at distance and instant recognition of answer slots matter more than novelty. Block-based cards also scale cleanly from a 360 px phone to a 1920 px screen.
**Rejected:** 3D/hyperrealism (motion-sickness risk, heavy assets, poor projector contrast), Claymorphism (pastel palette fails contrast on cheap projectors).

## D-018 â€” All colour lives in a CSS-variable token layer
**Date:** 2026-11-28
**Decision:** `packages/ui/src/tokens.css` is the only place raw hex values are allowed; the Tailwind preset maps names to `var(--token)`. `scripts/check-tokens.mjs` fails the build on any hex elsewhere (CI step added).
**Reason:** Tenant theming and light/dark must both work at runtime with no rebuild. A lint-level guarantee is the only way to stop drift as five games get built on top.
**Rejected:** A JS theme object compiled into Tailwind (needs a rebuild per tenant), runtime inline styles everywhere (defeats Tailwind's familiar utility classes).

## D-019 â€” Derived "ink" tokens for text on tinted surfaces
**Date:** 2026-11-28
**Decision:** Every tint pair has an explicit ink token: `--brand-ink` on `--brand-soft`, `--answer-{a..d}-ink` on their soft tints, and opaque `--medal-{1..3}` tints. Tenant themes derive `--brand-ink` via `inkOn()`.
**Reason:** The Playwright audit measured real failures the code review missed: `text-brand` on `bg-brand-soft` was 4.24:1, avatar initials 4.4:1, and `color-mix` rank badges 2.68:1. AA is a stated acceptance criterion, so tints may not be generated ad hoc.
**Rejected:** Lowering the audit threshold to the measured values, using `color-mix` with alpha (non-deterministic contrast against whatever sits behind it).

## D-020 â€” Tenant brand colours are contrast-corrected at resolve time
**Date:** 2026-11-28
**Decision:** `resolveTenantTheme()` darkens a light brand until white text reaches 4.5:1 (light mode) or lifts it toward white against the dark surface (dark mode), then picks black/white as the foreground by relative luminance. Invalid input falls back to the default brand.
**Reason:** Tenants supply arbitrary brand colours (a corporate yellow is a realistic case). Without correction the primary CTA becomes unreadable, and a colour picker bug should never be able to inject a non-colour.
**Rejected:** Trusting tenant input as-is, refusing brand colours that fail contrast (a support burden for every customer).

## D-021 â€” Answer choices are colour + shape + letter
**Date:** 2026-11-28
**Decision:** `AnswerButton` always renders a shape glyph and the letter, not only a colour fill.
**Reason:** WCAG 1.4.1 requires a non-colour channel; a significant minority of corporate players are colour-blind and projector colour rendition is unpredictable.
**Rejected:** Colour-only slots (fails 1.4.1), letter-only slots (slower to scan from a distance).

## D-022 â€” Radix primitives over hand-written dialogs and toasts
**Date:** 2026-11-28
**Decision:** `Modal` wraps `@radix-ui/react-dialog`; `Toast` wraps `@radix-ui/react-toast`.
**Reason:** Focus trapping, `Esc`, scroll locking, aria wiring and announcement are exactly the things hand-rolled versions get wrong, and they are the highest-value accessibility wins per line of code.
**Rejected:** Hand-written modal (repeated focus bugs), a larger component library such as MUI/Chakra (theme conflicts with the token layer and a much bigger bundle).

## D-023 â€” The styleguide is lazy-loaded
**Date:** 2026-11-28
**Decision:** `/styleguide` is a `lazy()` route, excluded from the entry bundle.
**Reason:** It pulled the entry bundle to 111 kB gzip, which matters on the phones and venue wi-fi the product targets. Splitting restored 90.50 kB for players, and the styleguide still ships for design review.
**Rejected:** Bundling it in the entry (worse mobile load time), building it only in dev (stale in production previews and screenshots).

## D-024 â€” Fonts load from the Google Fonts CSS API via `<link>`
**Date:** 2026-11-28
**Decision:** `index.html` links `Inter`, `JetBrains Mono` and `Noto Sans Devanagari`; no hand-written `@font-face` URLs.
**Reason:** Hand-authored `fonts.gstatic.com` URLs 404'd during the audit. The CSS API negotiates WOFF2 and serves the Devanagari subset for Hindi automatically.
**Rejected:** Self-hosting the woff2 files now (better for venue networks with no internet, but adds a build step and licence review; revisit in P13 as a documented improvement), `@fontsource` packages (three more dependencies to keep in sync).

## D-025 â€” Playwright `css.postcss` owns the Tailwind pipeline
**Date:** 2026-11-28
**Decision:** Configure Tailwind + autoprefixer in `vite.config.ts` under `css.postcss`, and set `content` to scan `packages/ui/src` as well as the app.
**Reason:** A Vite plugin built by spreading the tailwind PostCSS plugin object silently did nothing â€” the build emitted `@tailwind` directives verbatim and zero utilities, which nothing caught until CSS was inspected by hand. A named CI-visible pipeline plus a build-size check is the durable fix.
**Rejected:** A separate `postcss.config.mjs` (a second source of truth for the preset), a Vite plugin wrapper (this is the exact failure that was hit).

## D-026 â€” Screenshot/audit script gates P2, Playwright project lands in P12
**Date:** 2026-11-28
**Decision:** `scripts/screenshot-styleguide.mjs` captures 4 theme variants at 360×800 and 1920×1080 and runs a focused audit (accessible names, 44 px targets, horizontal overflow, WCAG contrast, failed requests). It is run manually in P2 and promoted to a Playwright project with axe in P12.
**Reason:** Page load, token wiring and contrast were all wrong at P2 and no unit test could see it. A script is cheap now and becomes the E2E foundation later.
**Rejected:** Deferring all visual verification to P12 (would have shipped a blank app for six phases), eyeballing screenshots (not reproducible, and the agent cannot view images).

## D-027 â€” Failed intents are correlated server-side via the socket context
**Date:** 2026-11-29
**Decision:** The gateway records the in-flight `opId` on the socket context before dispatch and `sendError` copies it onto every `error` frame automatically. No handler passes `opId` by hand.
**Reason:** Every rejected intent (locked room, kick, name clash) was silently timing out on the client because `error` frames carried no `opId`, so the 10 s timeout was the first thing the user saw ("the server took too long"). Centralising it means a new handler cannot reintroduce the bug.
**Rejected:** Passing `opId` explicitly at each of the ~18 `sendError` call sites (easy to forget, and the parse/rate-limit paths reject before any handler runs), acking failures on the `ack` channel (breaks the "ack means applied" invariant the idempotency replay depends on).

## D-028 â€” The browser client does not run the Zod protocol schemas
**Date:** 2026-11-29
**Decision:** Add a Zod-free `@party/protocol/runtime` entry (plus Zod-free `message-types.ts` and `envelope.ts`). The client validates inbound frames with a cheap `isServerMessageType` type guard instead of `parseServerMessage`. The server keeps full Zod validation on every intent.
**Reason:** The schema graph cost 146 kB in the browser bundle (entry 449 kB raw / 142 kB gzip) to validate data from a server the client already trusts, and Lighthouse performance sat at 89 against a 90 floor. Moving to the runtime entry cut the entry to 392 kB raw / 129 kB gzip and lifted performance to 92. Untrusted input still originates only at the server, where validation remains mandatory.
**Rejected:** Bundling Zod and raising the Lighthouse floor (accepts ~13 kB gzip of dead weight on every controller), lazy-loading the validator (the first snapshot would still wait on a second chunk), dropping the inbound check entirely (a malformed frame should surface as an error, not a crash).

## D-029 â€” `localhost` is banned in proxy targets and test probes
**Date:** 2026-11-29
**Decision:** Vite proxy targets and Node `fetch` probes use `127.0.0.1` / the resolved hostname explicitly; browser-facing test URLs use `localhost`.
**Reason:** On Windows `localhost` resolves to `::1` first while the API binds `0.0.0.0`, so the preview proxy returned 500 on every WebSocket upgrade and Node's `fetch` refused connections to a server that was demonstrably up. Both cost significant debugging time.
**Rejected:** Binding the API to `::` (changes deployment behaviour to satisfy a dev-only quirk), `dns.setDefaultResultOrder('ipv4first')` (a process-global side effect in tests).

## D-030 â€” E2E suites own their builds, ports and teardown
**Date:** 2026-11-29
**Decision:** Every scripted suite (`e2e-lobby`, `e2e-pwa`, `lighthouse`) rebuilds the web bundle first, runs on dedicated high ports, and kills child **process trees** via `taskkill /T /F` on Windows. `scripts/e2e-stack.mjs` is the shared helper.
**Reason:** Three separate false diagnoses came from stale artifacts: a preview serving an old `dist` made a font fix look ineffective, and orphaned previews held ports so a fresh one silently never bound. The suites must prove they are testing current code.
**Rejected:** Relying on `pnpm build` being run beforehand (it was not, repeatedly), a single shared E2E port (parallel suites collide), `child.kill()` alone (it kills the shell, not the node process, leaving orphans).

## D-031 â€” Lighthouse 12 has no `pwa` category; installability is asserted by Playwright
**Date:** 2026-11-29
**Decision:** `scripts/lighthouse.mjs` gates performance/accessibility/best-practices only. PWA acceptance is proved by `scripts/e2e-pwa.mjs`, which checks the manifest, real PNG icons, service-worker activation, precache contents, `/api` + `/socket.io` exclusion and an offline reload.
**Reason:** Lighthouse 12 removed the PWA category entirely (it scored 0 and the audits were absent), so a `pwa` threshold would silently pass or fail on nothing. The Playwright suite tests the same properties against real browser behaviour, which is stronger evidence than a Lighthouse score.
**Rejected:** Pinning Lighthouse 11 for its PWA category (older engine, and the checks would still be indirect), shipping a custom PWA audit aggregation (reinvents the Playwright checks already written).

## D-032 â€” Fonts load non-blocking
**Date:** 2026-11-29
**Decision:** The Google Fonts stylesheet is requested with `media="print"` and flipped to `all` on load, with a `<noscript>` fallback. The system font stack remains the fallback.
**Reason:** The stylesheet was the single largest render-blocking resource on throttled mobile (855 ms wasted). Non-blocking load lets first paint happen immediately and the webfont swap in.
**Rejected:** Self-hosting (deferred to P13, see D-024), `font-display: optional` (would often never show the brand font on a cold venue connection).

## D-033 â€” One generic game runner, with the module's state type erased at the boundary
**Date:** 2026-11-29
**Decision:** `GameRunner` owns start/tick/intent/facilitator/views/standings for every game, and holds the game module's state as `unknown` through an internal `ErasedModule` interface. Each game ships a thin adapter (`games/adapters/<game>.ts`) that casts the module once, at that boundary, and is the only place the concrete state type appears.
**Reason:** Five games with five bespoke runners would duplicate the reconnect-safe tick loop, RTT compensation, dedupe and view projection â€” the parts most likely to harbour subtle bugs. Erasing the state in one audited place keeps the runner genuinely reusable while still being strictly typed at every public method. The alternative, generics parameterised over the state type, pushed a type parameter through the whole server for no runtime benefit.
**Rejected:** A generic `GameRunner<S>` (viral type parameter, and the session map would need a union or an existential anyway), per-game runner classes (duplication), storing state as untyped JSON at the module level (would have weakened the engine's own contract).

## D-034 â€” Starting a game is an HTTP call, not a socket intent
**Date:** 2026-11-29
**Decision:** `POST /api/rooms/:code/games` starts a game, authenticated with the host's `x-session-token`. The socket carries only gameplay intents and facilitator commands.
**Reason:** Starting a game is a one-off, idempotency-sensitive administrative act, not a high-frequency input; HTTP gives clean status codes (401/403/404/409), a natural place for the Fastify body schema, and a plain rate limit. It also keeps the socket protocol smaller, and the room broadcast that follows distributes the result to everyone including the host.
**Rejected:** A `game.start` intent (would need the same auth logic inside the gateway and loses HTTP semantics), letting the facilitator command double as start (conflates starting with controlling, and the game must exist before it can be controlled).

## D-035 â€” Acks are a separate `ack` event, not a socket.io callback
**Date:** 2026-11-29
**Decision:** The client emits `message` envelopes and the server replies by emitting an `ack` event carrying the same `opId`; failures arrive as `message` frames with `t: 'error'` and the same `opId`.
**Reason:** A socket.io ack callback cannot be replayed for a duplicate `opId` without keeping the callback alive across reconnects, and it cannot be recorded for idempotent replay at all. A first-class `ack` event makes dedupe/replay trivial (the recorded ack is simply re-emitted) and survives a reconnect, because the client matches on `opId` rather than on a local callback identity.
**Rejected:** socket.io callbacks (not replayable, so a reconnect mid-intent either double-applies or hangs), a correlation id inside the payload with no callback (functionally the same as the chosen design but needs an extra envelope field).

## D-036 â€” A bad game config is a 400, never a 500
**Date:** 2026-11-29
**Decision:** The start-game route wraps `runner.start` in a try/catch and returns `400 INVALID_GAME_CONFIG` when the module's own Zod validation throws.
**Reason:** Found by the P4 acceptance run: `questionTimerSec: 4` violated the module's documented 5 s minimum and the client received a `500` with a Zod stack trace, which reads as a server fault. A caller's invalid input must never be reported as an internal error, and the game module should not have to know about HTTP status codes.
**Rejected:** Duplicating every game's config schema in the route (guaranteed to drift from the module), letting the module return a `Result` from `start` (changes the contract for every game and still needs HTTP mapping here).

## D-037 â€” One payload build and one diff per broadcast; answer bursts coalesced
**Date:** 2026-11-29
**Decision:** `broadcastSnapshot`/`broadcastGame` build the room payload at most once per role variant (player / elevated) and memoise the delta diff for the four possible (prev, next) variant pairs. Answer intents coalesce into one `broadcastGame` per room per event-loop turn via `setImmediate`; phase transitions still broadcast immediately.
**Reason:** Measured, not assumed. The room projection was rebuilt **per socket**, making a broadcast O(n) work and a 500-seat join storm O(nÂ²): 500 joins took 143 s, and 200 simultaneous answers could not all be acked. Serialising a 500-name roster costs ~73 ms per rebuild. After the change: 500 joins 143 s â†’ 62 s, 100 answers 1838 ms â†’ 102 ms, 400 answers (timing out) â†’ 1504 ms, and 500 bots × 3 questions answered with **zero drops** at a server-side p95 of 10 ms.
**Rejected:** Dropping the per-socket delta baseline and always sending full snapshots (much more bandwidth per frame, worse on phones), debouncing answers on a timer (adds latency to the *last* answer of a burst; `setImmediate` coalesces the burst and costs ~0 ms for a lone answer), moving the fan-out to a worker thread (premature â€” the coalesced fan-out now fits the budget).

## D-038 â€” Game-view secrets are revealed by phase, and the timer denominator ships in the view
**Date:** 2026-11-29
**Decision:** Player views carry `correctIndex: null` and no `explanation` until the reveal phase, and `timeRemainingMs` only after reveal. Both views include `windowMs` so client timers have an honest denominator.
**Reason:** A player's device is untrusted, so anything sent early is available to a modified client. `windowMs` is not a secret (the countdown already exposes the remaining time) and without it every client would have to hard-code a duration the config can change. Exposing `timeRemainingMs` only after reveal lets the P4 acceptance test recompute the awarded points from the wire, which is what proves the scoring is honest.
**Rejected:** Sending the full question including the answer and relying on the UI not to render it (trivially bypassed), omitting `windowMs` and deriving the bar's scale from the first observed deadline (wrong whenever the timer is extended).

## D-039 â€” The 500-bot load run measures the server, not the harness
**Date:** 2026-11-29
**Decision:** `scripts/load-500.mjs` drives 500 real Socket.IO clients from one process at concurrency 10 and asserts the acceptance criterion against the server's own `party_intent_duration_seconds` histogram p95 (< 50 ms). Harness-side round-trip and event-loop lag are printed for context but never asserted.
**Reason:** With 500 bots on one event loop the test process becomes the bottleneck, so client-observed latency mostly describes the harness. Measured: 100 joins take ~1 s at concurrency 10 (p95 146 ms) and also ~1 s at concurrency 100, but the p95 rises to 850 ms â€” more concurrency bought no throughput, only noise, because both runs are limited by the single process. Asserting harness numbers would have made a healthy server look broken and an overloaded one look fine.
**Rejected:** A k6/artillery profile (needs a real load-generator binary; deferred to P12), many bot processes (defensible, but the server-side histogram is the criterion either way and one process keeps the script dependency-free), asserting client-side p95 (measures the wrong thing).

## D-040 â€” A late answer is `PHASE_MISMATCH`, not `NOT_ALLOWED`
**Date:** 2026-11-29
**Decision:** When a game module rejects an intent for timing reasons (`WRONG_PHASE`, `PAUSED`), the server maps it to `PHASE_MISMATCH`. Other module rejections keep `NOT_ALLOWED`.
**Reason:** The load run surfaced hundreds of "late answer" errors as `NOT_ALLOWED`, which reads as an authorisation failure and sent the diagnosis down an auth path that was entirely correct. The client also needs to distinguish "you were too slow / it is not open yet" (retryable, show a gentle message) from "you may not do that" (show a permission error).
**Rejected:** Passing the module's own string codes straight onto the wire (leaks internal vocabulary and widens the client's error surface), a single generic error code (loses the distinction that both the UI and the diagnosis depend on).

## D-041 â€” The trivia acceptance test allows a one-point drift only at a rounding boundary
**Date:** 2026-11-29
**Decision:** `scripts/e2e-trivia.mjs` recomputes every score from the wire, and accepts a per-question gain if it matches either exactly or within a `Â±25 ms` band around the reported timing, capped at one point of total drift per affected question. The total is still the sum of the *recomputed* points, never the server's own gains.
**Reason:** The server scores with `effectiveTs`, which credits back the player's estimated one-way latency, so the timing it scores with differs from the `timeRemainingMs` it reports by the half-RTT. When the speed term lands exactly on `x.5` (e.g. `947.5 × 1.1 = 1042.25`), a few milliseconds of that difference flips the rounded result by one point. The check failed intermittently for exactly that reason. Verified that the band cannot mask a real bug: with the streak multiplier removed, the recomputation is `948` against the server's `1042`, far outside any band the timing can explain.
**Rejected:** Comparing only the total (loses per-question evidence), dropping the scoring recomputation to a smoke check (it is the main thing that proves the game is honest), widening to a percentage tolerance (a percentage of a large score can hide a whole missing multiplier).
## D-042 â€” Bluff keeps authorship out of the data, not behind a flag
**Date:** 2026-11-29
**Decision:** Pre-reveal Bluff views contain no `authorId`, no author name and no `isTruth` marker at all. The host screen sees an anonymous `{ optionId, text }[]`; attribution exists only in `revealedAnswers()`, which is only ever called for `reveal`/`scores`/`finished`. Option ids are opaque and allocated from a monotonic per-round counter.
**Reason:** The spec requires that anonymity be "enforced server-side", not by the UI choosing not to render a field. A `hidden: true` flag is a promise the next contributor can break by accident; an absent field is a fact the test can assert. Counter-derived ids (rather than the player id or the array index) also avoid the subtler leak where an id's ordering or shape encodes submission order.
**Rejected:** Including `authorId` with a `hidden` flag (one careless render away from a leak), deriving the option id from the player id (trivially reversible), hashing the author id with a per-game salt (still a stable per-author identifier, so two rounds could be correlated).

## D-043 â€” Auto-fill happens at lock time, not at round build
**Date:** 2026-11-29
**Decision:** `buildRound(..., autoFill: false)` places only the truth when writing opens; the `autoFill: true` path runs at lock (writing timer expiry or skip) and fills anyone who did not submit. Option ids already issued are preserved across that rebuild, and new ids are allocated past the highest existing suffix.
**Reason:** Pre-filling at open time made every real submission fail the "already answered" guard â€” a bug the anonymity tests caught immediately. The first design also derived ids from the submission count, which collided with the truth already occupying slot 0, so a player's `vote` could target the truth's id. Both are cases where the *test*, not the code review, found the defect.
**Rejected:** Editing a player's placeholder in place on submit (works, but would let a player overwrite an auto-fill after seeing others' answers if ordering were ever wrong), rebuilding ids wholesale at lock (invalidates a vote already in flight).

## D-044 â€” The Bluff pack is validated as content, including placeholder safety
**Date:** 2026-11-29
**Decision:** `test/bluff-seeds.test.ts` requires â‰¥20 prompts, unique ids and truths, the `___` blank marker, known categories, corporate-safety regexes, and that **no placeholder is near-duplicate of its truth**.
**Reason:** The placeholder check caught a real content bug: prompt `bluff-017` had truth "Monday" with placeholder "Sunday", one edit apart, which the near-duplicate rule rejects as "too close to the truth". A silent player would have been auto-filled with an answer the server itself considers invalid. Fixing the *content* rather than loosening the rule keeps the filter honest for real players.
**Rejected:** Exempting auto-filled answers from validation (they would then be the one path that can inject a near-truth, which is exactly what the rule exists to stop).

## D-045 â€” The abuse filter matches whole words and enumerates ambiguous leetspeak
**Date:** 2026-11-29
**Decision:** `moderation.ts` folds text to a comparison key, matches only whole words, and expands ambiguous leetspeak characters (`4` â†’ `a`|`u`, `1` â†’ `i`|`l`) into every reading rather than picking one. Masking is applied per original token, so `$hit` and `f4ck` are starred without the folded form ever reaching a player.
**Reason:** A substring filter rejects "Scunthorpe", "assassin" and "cocktail" â€” 20 such innocent strings are asserted never to block, because in a workplace game a false positive is worse than a mild word reaching the board. Folding to one leetspeak reading lets a player deliberately choose the reading the filter did not pick. Masking per original token preserves the player's casing and the string's length, so the layout does not jump.
**Rejected:** A library blocklist (larger, mostly English, and the Hinglish set is what this audience actually writes), deleting the whole submission on any hit in `mask` mode (destroys play for a single careless word, and the moderator can still remove it from the queue).

## D-046 â€” Game-specific facilitator actions travel as one generic `override` command
**Date:** 2026-11-29
**Decision:** `facilitatorCommandSchema` gains a single `override` variant `{ cmd, action, target?, text? }` with `action` a short module-defined verb (max 32 chars), `target` max 64, `text` max 240. `toFacilitatorCmd(wire, gameId)` translates it to `{ type: 'override', data: {...} }` and validates `action` against a **per-game allow-list**, keyed on the game the *server* is running â€” never on a `gameId` the client sent.
**Reason:** Three phases need facilitator actions beyond the generic transport commands: Bluff's moderation queue (approve/replace/remove) and reveal driving, Survey Showdown's "accept as X" (spec line 380), and Draw & Guess's admin approve/remove. Adding a wire variant per game would make every game a protocol change and force clients to version against each other. One generic verb keeps the wire stable. The allow-list is the security boundary: `override` data reaches module code, so an unknown verb must be rejected at the edge rather than forwarded. Keying it on the server's running game means a client cannot claim a game it is not playing to unlock another game's verbs.
**Rejected:** A per-game discriminated union on the wire (correct but turns each new game into a protocol/versioning change and bloats the client bundle with every game's command names), passing `override` straight through to the module (lets arbitrary strings reach module internals and makes "nothing happened" indistinguishable from "not allowed"), a generic `facilitator` event per game (the existing `game.facilitator` already carries `gameId`; a second route would need its own auth, dedupe and rate limiting).

## D-047 â€” The round is built when the prompt beat opens, and `openWriting` is the only way into writing
**Date:** 2026-11-29
**Decision:** `nextRoundOrScores` builds round *n+1* when the announcement beat starts. All three routes into writing â€” `start`, `skip` from `prompt`, and the beat timeout â€” delegate to one `openWriting(state, now)` helper that builds the round only if it is missing.
**Reason:** The E2E found a room-wedging bug that no unit test had covered. Rounds were built lazily when writing opened, so a host tapping "open writing" during the announcement ran `openVoting` against a non-existent round, got `NO_ROUND`, and the game could never advance again â€” a dead room, not an error message. `skip` from `prompt` also fell through to `openVoting`, discarding the round's entire writing time and auto-filling every answer. Both defects were consequences of three callers each holding their own copy of "enter writing". Building the round at the beat also guarantees the prompt the host announces is the same object players write against.
**Rejected:** Building lazily and making `openVoting` create a round on demand (papers over the wedge but leaves three inconsistent entry points and auto-fills silently), guarding `prompt`-skip with `NO_ROUND` (turns a wedged room into a wedge with a nicer message â€” the host has no other control that advances the round).

## D-048 â€” Facilitator review decisions survive the voting lock
**Date:** 2026-11-29
**Decision:** When `openVoting` rebuilds the submission list to add auto-filled answers, it copies each surviving submission's `optionId`, `review`, `text` and `moderated` from the previous list rather than re-deriving them.
**Reason:** The rebuild reset `review` to `pending`, so every approve/remove/replace a moderator made during writing was silently undone at the moment voting opened â€” the exact moment the review queue's work has to hold. The regression test asserts a removed answer stays absent and cannot be voted for, and that an approved one is approved.
**Rejected:** Freezing the submission list entirely once any review has happened (a moderator who clears the queue before the last player submits would block legitimate auto-fill), separate per-option review state keyed outside the round (breaks the "state is JSON-serializable and self-contained" contract the runner relies on).

## D-049 â€” `runner.start` reports config rejection instead of throwing
**Date:** 2026-11-29
**Decision:** `GameRunner.start` catches an adapter's `create` throwing (a `ZodError` from config validation) and returns `{ ok: false, code: 'INVALID_GAME_CONFIG' }`. `app.ts` maps that code to HTTP 400 and every other failure code to 409.
**Reason:** `start` declares a `Result` union, but a bad config escaped as an exception â€” so a caller that correctly checked `ok` could still crash, and the type was lying. The unit test that was supposed to prove rejection passed only because it expected a throw, which is how the mismatch survived. Catching in the runner also guarantees a failed start leaves `this.run` untouched, so a room cannot be half-opened into a game.
**Rejected:** Keeping the throw and documenting it (leaves a `Result` type that must not be trusted), validating config in `app.ts` before calling `start` (duplicates each game's schema at the HTTP layer, and the runner would stay unsafe for any other caller).

## D-050 â€” The abuse filter's parsers are bounded against expansion attacks
**Date:** 2026-11-29
**Decision:** `foldVariants` caps enumeration at 32 variants, and the character-class normalisation uses `\p{L}` rather than an explicit Devanagari range.
**Reason:** Every ambiguous leetspeak character doubles the variant count, so an answer of sixty `4`s would be 2^60 strings â€” a one-line denial of service against the event loop, reachable by any player. A test asserts the count stays â‰¤32 and that a maximally ambiguous 60-character answer screens in well under 100 ms. The old `\u0900-\u097F` range also swallowed combining marks, which lint flagged as a misleading class because a mark can attach to the preceding character; `\p{L}` is both clearer and correct for every script.
**Rejected:** Removing the enumeration and folding each ambiguous character to one candidate (lets a player choose the reading the filter did not pick â€” the original bug), rejecting long answers before screening (limit is 60 characters by design, and the bound must hold at the maximum legal length).

## D-051 â€” Survey buzzer ties rotate on tie **wins**, not losses
**Date:** 2026-11-29
**Decision:** A face-off is a tie when the top two RTT-compensated times are within `TIE_WINDOW_MS = 5`. The tie goes to the team with the fewest tie **wins**, rotating by the number of ties decided so far; `tieStreaks` is therefore a per-team count of ties won.
**Reason:** The spec asks for a tie-break that is both deterministic and fair. Counting *losses* satisfies determinism and quietly violates fairness: the team that has never won also has never lost, so it stays at zero losses and wins every subsequent tie forever â€” exactly the outcome the requirement exists to prevent. A test of 30 consecutive ties across three teams proves each wins exactly a third. The whole arbitration depends only on compensated times and on state the module persists, so no `Math.random` or ambient clock is involved and a replay reaches the same board.
**Rejected:** Raw server arrival time (rewards whoever's packet landed first, not whoever pressed first, which is why RTT compensation exists), a random tie-break (not deterministic, so a reconnect or replay could change the result), always giving the tie to the faster-typing team (a permanent advantage for the same two captains across a whole game).

## D-052 â€” Pause is a boolean flag, not a sentinel deadline
**Date:** 2026-11-29
**Decision:** `SurveyState` carries `paused: boolean` and `pausedRemainingMs: number | null` instead of reusing `pausedAt`. `pause` stores `null` for a phase with no deadline; `resume` restores it as a fresh deadline.
**Reason:** The first implementation stored the absolute deadline in `pausedAt` and treated non-null as "paused". Any phase without a deadline (`finished`, or a round whose clock was already cleared) could therefore never be paused â€” `pause` was refused as "already paused" because `null` read as the not-paused value it was also being used for. One field cannot mean both "is paused" and "which moment the clock stopped at". The new shape also removes `pauseOffset`, which existed only to correct a deadline that had already been overwritten.
**Rejected:** Adding a separate `pausedFlag` while keeping `pausedAt` (two sources of truth that can disagree, which is the bug in a new outfit), pausing with a far-future sentinel deadline (a paused game would look like it had a year-long timer in every view and on every reconnect).

## D-053 â€” Survey questions are dealt by the server and never accepted from a room config
**Date:** 2026-11-29
**Decision:** `surveySettingsSchema` (team count, rounds, timers, strikes) validates what a host sends; the question pack is loaded from `scripts/seeds/survey.json` server-side and dealt with the game's RNG. Any `questions` key a client sends is ignored.
**Reason:** A client-supplied board is a client-supplied answer key: a host (or anyone who could reach the start endpoint) could write a board whose answers they already know, or one with one answer worth 1000 points. It also makes the game's content unauditable. Splitting the schema was also forced by Zod â€” `surveyConfigSchema` carries a `superRefine` content check, so it is a `ZodEffects` and has no `.omit`; the settings object has to exist separately to be partial-validated by the server.
**Rejected:** Accepting questions from the config and validating them (still lets the room pick a rigged board), merging settings and questions into one schema and stripping the pack in the adapter (the adapter would then be the security boundary instead of the schema).

## D-054 â€” The facilitator's seat is not a contestant seat
**Date:** 2026-11-29
**Decision:** When a game starts, `seatsOf(room)` excludes the host's seat **if at least one other member is in the room**. If the host is alone, they are the only player and the game includes them as before.
**Reason:** The host is a facilitator who watches the board and drives phases; they are not competing. Counting them made 12 players + 1 host deal 13 seats into 7/6 teams instead of 6/6, so one team permanently held an extra player in every team game, and trivia awarded a "competitor" slot to someone who would never answer â€” inflating `answered/total` and shortening every question's effective pace. The host-alone case is the real one in a solo test run, and refusing to start there would be worse than including them.
**Rejected:** Excluding the host unconditionally (breaks solo-host testing and the `NO_PLAYERS` boundary), marking the host seat `role: 'spectator'` in the protocol (a bigger change to a field other code reads, for the same effect at one call site), letting the client send the roster (the server owns membership).

## D-055 â€” The guess clock starts at the buzz, not at the faceoff deadline
**Date:** 2026-11-29
**Decision:** `onBuzz` sets `deadline: ctx.effectiveTs + config.guessMs`.
**Reason:** The faceoff deadline is, by definition, in the past or nearly so at the moment someone presses â€” pressing just before it expires is the normal case, not the exceptional one. Computing `deadline + guessMs` therefore gave the winning team the *remainder* of a window that had already run out, so `onTick` immediately moved `play â†’ steal` and the team that won the race never got a turn. The bug was invisible to unit tests that passed a future deadline `now`, and only the E2E surfaced it.
**Rejected:** Reusing the faceoff deadline as the guess deadline (no guess time at all), adding a fixed grace period on top (the window would still shrink as the faceoff runs down â€” the same bug, smaller).

## D-056 â€” `NOT_YOUR_TURN` is its own error code
**Date:** 2026-11-29
**Decision:** Add `ErrorCode.NOT_YOUR_TURN`. The server maps the engine's `NOT_CAPTAIN`, `NOT_CONTROLLING` and `IS_CAPTAIN` results to it; `WRONG_PHASE`/`PAUSED` keep mapping to `PHASE_MISMATCH`; everything else stays `NOT_ALLOWED`.
**Reason:** "Not allowed" and "not your turn" need different UI. A teammate who taps a guess should be told to wait for the captain, not shown an error that reads like a permissions or session failure. Collapsing them also made the acceptance test unable to distinguish a real authorization bug from correct turn enforcement â€” the first E2E run reported a correctly-rejected non-captain buzz as `NOT_ALLOWED` and it looked like auth was broken.
**Rejected:** A free-form `message` only (untranslatable â€” clients map codes to localised strings), reusing `PHASE_MISMATCH` (it is not a timing problem), one code per engine result (five wire codes for two user-facing situations).

## D-057 â€” The drawing surface is a 4:3 logical canvas with 0..1 normalized coordinates
**Date:** 2026-11-29
**Decision:** Every stroke point is stored and transmitted as `[x, y]` in 0..1 on both axes, clamped on arrival. The aspect ratio is fixed at 4:3 (`DRAW_ASPECT`), and brush sizes are stored in host pixels at a 1200-wide reference canvas, scaled to whatever surface is drawing.
**Reason:** The drawer is on a phone held in portrait; the host is on a projector. If points were stored in device pixels, the same stroke would render at a completely different shape on the two surfaces, and a reconnect on a different screen size would silently redraw the picture wrong. Normalizing makes the recording independent of both screens, which is what lets the host render a stroke identically to how the drawer drew it. Clamping rather than rejecting out-of-range points is deliberate: a stray pixel outside the canvas is a client bug, and dropping the whole batch would visibly break a line the drawer can see on their own screen â€” the shape matters more than the coordinate being strictly legal.
**Rejected:** Storing device pixels and scaling on render (a reconnect on a different device cannot then recover the original geometry), a square canvas (wastes the projector's width and makes drawings crop on phones), normalizing per-axis independently (a circle drawn on a 4:3 phone would become an oval on the 16:9 projector).

## D-058 â€” Stroke data lives in a transport-side log, not in game state
**Date:** 2026-11-29
**Decision:** The `draw` module stores only *counts* (`strokeCount`, `pointCount`, `canvasCleared`) and the rules around them. The actual strokes live in a `StrokeLog` owned by the `GameSession`, relayed on a dedicated `stroke` socket event rather than through `state.snapshot`/`state.delta`.
**Reason:** At 20 Hz a busy drawer sends roughly 1200 points a minute. Folding that into game state would make every tick's snapshot, every delta patch, and every reconnect carry the whole drawing, and each 50 ms batch would bump the room state version â€” re-sending the lobby to 500 sockets twenty times a second to deliver a line. Keeping the module pure and JSON-small also preserves the `GameRunner`'s erased-state contract (D-033). The trade-off is stated openly: drawing latency beats perfect history, so the log is capped by the same `DRAW_LIMITS` the module enforces, and `undo`/`clear` are recorded as tombstones rather than array surgery so a host that connects halfway through still replays to the same canvas.
**Rejected:** Putting strokes in `DrawState` (makes snapshots O(canvas) and breaks the pure-module contract), a WebSocket per stroke (handshake and framing overhead for a 60-byte batch), sending absolute canvas snapshots periodically (enormous bandwidth, and it loses the incremental-draw feel), rewriting the log on undo (a late joiner would need the post-rewrite state rather than the event history, so the log stops being the single source of truth).

## D-059 â€” `close` is never reported for words of 3 characters or fewer
**Date:** 2026-11-29
**Decision:** `judgeGuess` returns `close` only when both the guess and the secret are at least 4 characters and are exactly one edit apart. Below that it returns `wrong`.
**Reason:** A false "so close" is worse than no feedback. With a 3-letter secret, `cat` and `car` and `cap` are all one substitution apart, so telling a player they are close sends them hunting for a spelling fix that does not exist and which, if they find it, still is not the answer. The seed pack is also checked for any two words within one edit of each other, so a "close" is only ever the intended near-miss and never a trap the pack itself planted.
**Rejected:** Always reporting `close` at distance 1 (noisy and misleading for short words), reporting the edit distance to the player (turns the round into a solver rather than a guessing game), a dictionary-wide "did you mean" list (leaks the answer's neighbourhood).

## D-060 â€” Correct guesses are private; the room sees a count, never a name, until the round ends
**Date:** 2026-11-29
**Decision:** A correct guess marks the solver in their own view only. Other players see `solvedCount` rise; the host sees `solvedCount` too and receives `solvedNames` **only once the phase has left `drawing`**.
**Reason:** The host view is projected on a shared screen, so anything in it is public. Naming who solved it mid-round tells the whole room that the solver's guess â€” often announced out loud â€” was right, which ends the round for everyone else without them solving anything. The original implementation did leak names while live; the engine's own comment said counts-not-names but the host view contradicted it, and only the E2E caught the discrepancy because the unit test had been written to assert the leaky behaviour.
**Rejected:** Showing names to the host only (the host view is the most public surface in the system), hiding the count too (players need to know the round is progressing), showing "someone" anonymously (a count already conveys that).

## D-061 â€” Guessers are paid at the moment they guess, not at the reveal
**Date:** 2026-11-29
**Decision:** `onGuess` adds the speed-weighted points to the solver's score immediately and records the solve in `solved`; `finishRound` pays only the drawer.
**Reason:** The first implementation accumulated solve points in `finishRound`, so a correct guess showed a score of 0 for the remainder of the round. To a player that reads as "my answer did not count", and it invited a second, pointless guess at an already-solved word. Paying at the guess also makes the score in the controller a live, meaningful number rather than something that appears only after the reveal. `finishRound` must not re-add the points, or every solve double-counts.
**Rejected:** Keeping the deferred payment and showing a preview score (two sources of truth for one number), paying the drawer per solver at reveal but guessers immediately (asymmetric and confusing to explain on the board).

## D-062 — Submission content is untrusted all the way through
**Date:** 2026-11-29
**Decision:** Everything a colleague types or uploads is treated as hostile input: names and facts are normalised and length-capped at the schema, the declared mime type is ignored in favour of magic bytes, images are decoded and re-encoded rather than copied, and the resulting entries are re-validated by the module's own config schema before a game is dealt.
**Reason:** This is the first feature where the *content* comes from outside the room. A host is socially trusted; a colleague following a link is not, and the link can be forwarded to anyone. The failure that matters is not a crash but a stored artifact carrying someone's home address, which is why the re-encode is the load-bearing part rather than the limits.
**Rejected:** Trusting the client's `content-type` (trivially spoofed), storing the upload byte-for-byte with a metadata strip pass (any EXIF field the stripper does not know about survives; a fresh encode cannot carry one), validating only at the route (the module would then be the second line of defence for a shape it never checked).

## D-063 — No photo is stored without explicit consent, and "no consent" means no upload
**Date:** 2026-11-29
**Decision:** The consent checkbox gates the file input in the browser, and the server refuses a photo without `photoConsent: true` with `CONSENT_REQUIRED` *before* processing the image. Nothing is written. Unticking consent in the UI discards the file.
**Reason:** The alternative — accept the upload and simply never show it — looks equivalent from the host's side and is not: the bytes exist on disk, in backups and in any future export, for someone who never agreed to that. "Uploaded but hidden" is a promise that depends on every future feature remembering it; "never uploaded" does not.
**Rejected:** Accepting and hiding (see above), a separate consent endpoint (an extra round trip for a checkbox), treating a photo as consent by upload (people upload by accident and by autofill).

## D-064 — Duplicate colleague names are rejected outright
**Date:** 2026-11-29
**Decision:** `parseColleagueConfig` throws when two entries share a name (case- and space-insensitively) or an id.
**Reason:** The game shows four names and asks which person a fact belongs to. Two options reading "Priya" is not a hard question, it is an unanswerable one — and whichever one the player taps, the other is equally right. Rejecting at config time turns a confusing live failure into a clear message before the game starts.
**Rejected:** De-duplicating by appending an initial (still ambiguous to the room), letting the host disambiguate (same problem, later), picking one arbitrarily (loses a colleague's submission silently).

## D-065 — Events with fewer than four colleagues are padded from a generic name pool
**Date:** 2026-11-29
**Decision:** When an event has fewer than four colleagues, options are padded to four using `GENERIC_NAMES`, filtered so a filler never collides with a real name.
**Reason:** A two-option question is a coin flip, and the scoring curve assumes a four-way choice. Padding keeps the game's difficulty constant across event sizes. The filler names are obviously-not-your-colleagues so nobody suspects a ghost.
**Rejected:** Shrinking the option count for small events (changes the odds mid-event), refusing to run under four colleagues (a team of three should still be able to play), repeating a real name (see D-064).

## D-066 — Points fall linearly with the number of clues shown
**Date:** 2026-11-29
**Decision:** `pointsForFact(factsRevealed, settings, maxFacts)` interpolates from `floorPoints` at the first clue to `basePoints` at the last.
**Reason:** The point of the game is to answer on the least information. A linear curve makes that trade legible — a player who answers on clue one gets four times what a player who waits for four clues gets — without a cliff that makes the last clue worthless. It is also trivial to explain on the board.
**Rejected:** Flat points per correct answer (removes the reason to guess early — everyone waits for the last clue, and the game becomes a memory test), exponential decay (the second clue is then nearly free, which is backwards), bonus-only-for-first-clue (a single winner-takes-all moment rather than a gradient).

## D-067 — Submission tokens are hashed at rest and verified before their scope is checked
**Date:** 2026-11-29
**Decision:** Only `SHA-256(token)` is stored. `verifyToken` compares the hash first, and only then checks the tenant/event scope. A token from another event is reported as `UNKNOWN`, not `SCOPE`.
**Reason:** Hashing means a leaked store or a log line cannot be used to submit. Checking the hash before the scope keeps a cross-tenant probe indistinguishable from a wrong guess, so the endpoint cannot be used to enumerate which events exist. A constant-time comparison is used so the check itself does not leak the hash.
**Rejected:** Storing the token in plaintext (a database dump becomes a set of working links), checking scope first (tells an attacker the token is real but for another event), HMAC with a server secret (pointless here — the store already holds the secret, so this would only protect against a threat that also owns the server).

## D-068 — Every submission store operation is scoped; there is no unscoped lookup
**Date:** 2026-11-29
**Decision:** Every method on `SubmissionStore` takes a `SubmissionScope`, including reads by id. `photoKey` encodes the scope, and a photo is served only when the requesting room's scope equals the key's.
**Reason:** Cross-tenant leakage is the failure this platform cannot recover from, and it is almost always introduced by a convenient `getById` used in one route. Removing the method makes the leak impossible to write rather than merely discouraged. The photo path is checked before the blob is looked up, so a validly-shaped foreign key is 403 rather than 404 and does not confirm that the other event has such a photo.
**Rejected:** Scoping at the call site (one forgotten call is a breach), a global admin lookup (needs its own audit trail, not a general-purpose method), trusting a signed URL (the session is already the authority).

## D-069 — Photos are uploaded as JSON with base64, not multipart
**Date:** 2026-11-29
**Decision:** The submission body is JSON with a base64 `photoBase64` field, with a body limit of about 1.4× the 8 MiB image cap. `@fastify/multipart` is not used.
**Reason:** No new dependency for one field, and the client re-encodes to JPEG before upload anyway — a phone photo is 3–8 MB and the server keeps 1024 px, so downscaling in the browser is where the bandwidth saving actually happens. The declared mime type would be ignored either way.
**Rejected:** Multipart (a dependency, plus streaming complexity, for a payload the client has already shrunk), a separate upload endpoint returning a key (two round trips and an orphaned-blob cleanup path), sending the file from the browser unshrunk (8 MB uploads on conference wifi).

## D-070 — The colleague adapter reads a synchronous cache kept warm by the routes
**Date:** 2026-11-29
**Decision:** `ApprovedCache` holds the approved submissions for each tenant+event. `createColleagueAdapter` reads it synchronously at deal time; every route mutation refreshes it.
**Reason:** The game content changes per event and lives behind an asynchronous store, but `GameRunner.start()` is synchronous (a game is dealt inside the turn handling the start request) and `sessionFor()` is reached from the per-observation view projection, which can never await. Making the runner async would ripple through the gateway and the snapshot path for one game. The cache keeps the runner contract intact and confines the store knowledge to one class. Its limitation — another process's approval is not visible until refresh — is written into the class's doc comment and is exactly what P9 removes.
**Rejected:** An async runner (a large refactor across all five games and the whole snapshot path), reading the store inside `playerView` (a synchronous view function cannot do it, and it would query per observation), a bypass flag for tests (the tests would then not exercise the path that ships).

## D-071 — `entries` is always overwritten from the store, never merged
**Date:** 2026-11-29
**Decision:** `buildColleagueConfig` spreads the client's settings and then writes `entries` from the approved roster, discarding any `entries` the client sent. Consent is re-asserted at this boundary (`photoConsent === true` or the key is dropped).
**Reason:** The host config arrives over the wire and is not a trusted source for content the server is supposed to have vetted. Without the overwrite, a host frame could seed questions whose "answer" the same host already knew, or surface a photo that was uploaded without consent. There is a test that posts exactly such a frame and asserts the injected name never reaches the board.
**Rejected:** Merging client entries with stored ones (one is enough for an exploit), trusting the host because they are the host (the host is the person most able to benefit from rigging, and least likely to be the one harmed).

## D-072 — Rounds are pre-dealt at `init` so advancing needs no randomness
**Date:** 2026-11-29
**Decision:** `ColleagueState.dealt` holds every round's option order and answer index, computed at `init`. `openRound` reads from it and takes no `rng`. `nextRound` is a facilitator action, listed in the server's per-game `override` allow-list.
**Reason:** `onFacilitator` receives no randomness source, so a round that had to be shuffled on demand could only ever be advanced by the server — which is why the first implementation stalled after round one with every unit test passing. Pre-dealing keeps the module pure and the shuffle unpredictable to anyone watching. A missing deal throws rather than opening a round with a guessed answer index, and that throw has a test.
**Rejected:** Passing an `rng` into `onFacilitator` (widens a contract shared by five modules for one game's convenience), having the runner deal the round (the module would then no longer own its state), a deterministic index-by-round order (predictable to a player who has played before).

## D-073 — The final board is sent only in the `finished` phase
**Date:** 2026-11-29
**Decision:** `hostView` and `playerView` include `leaderboard: standingsOf(state)` when the phase is `finished`, and an empty array otherwise.
**Reason:** A party game must end with everyone knowing where they finished, so players get the board — the first version sent it to nobody and the projector would have ended on a blank screen. Sending it earlier would tell a player how many others still had to answer, which is information the host-only view of `answeredCount` deliberately withholds from them.
**Rejected:** Sending it to the host only (players would never see the result of a game they played), sending a truncated top-3 throughout (still leaks progress), sending it in `result` (that is mid-game — several rounds may remain).

## D-074 — The round waits at `result` for the host rather than advancing on a timer
**Date:** 2026-11-29
**Decision:** `closeRound` sets `phase: 'result'` with `deadline: null`. The next round opens only when the host sends `override { action: 'nextRound' }`.
**Reason:** The result screen is where the room reacts — somebody's fact just got attributed to the wrong person, and the laughter is the point of the game. A timer that advances after five seconds talks over that, and it removes the host's ability to let a good moment breathe.
**Rejected:** A fixed reveal timer (races the room's reaction), waiting for every player to tap "next" (one distracted player stalls the event), auto-advancing only when the host is idle (unpredictable on a projector).

## D-075 — Postgres via PGlite for tests and single-node runtime, behind a narrow `Db` interface
**Date:** 2026-11-29
**Decision:** The data layer is written against a three-method interface (`query`, `exec`, `transaction`) implemented by `PgliteDb`, which runs real PostgreSQL compiled to WebAssembly in-process. Tests, `pnpm dev` and a single-node deployment use PGlite. A `pg`-pooled implementation satisfies the same interface for a multi-connection deployment and is P13's work.
**Reason:** This machine has no Docker, no Postgres server and no Redis (D-006), and the spec's P9 acceptance asks for integration tests proving tenant isolation. The alternative was a hand-written fake, and a fake agrees with whatever it was written to agree with — it would have "passed" the isolation tests without ever exercising a constraint, a cascade or a foreign key. PGlite runs actual PostgreSQL 19: `gen_random_uuid()`, SQLSTATE codes, `timestamptz` semantics and cascade behaviour are all real, which is why the 18 tests in `db-schema.test.ts` mean something. The interface stays narrow so that the one thing PGlite cannot do (concurrent connections) is a contained substitution rather than a rewrite.
**Rejected:** `pg-mem` (an imitation of Postgres with documented gaps — the tests would be testing `pg-mem`), installing a Postgres server (not possible here, and shipping a schema tested only on my machine's server is no better), no database at all and an in-memory store (P9's whole point is durable multi-tenancy), Drizzle/Prisma over PGlite (an ORM plus its migration toolchain to generate SQL this project needs to read and audit anyway).

## D-076 — Tenant scope is a column and a predicate, never a filter added by callers
**Date:** 2026-11-29
**Decision:** Every tenant-owned table carries `tenant_id` as its first indexed column, and every data-access function takes a `TenantId` as its first argument and binds it into the SQL predicate. There is no function that returns a row without a tenant argument, and no "admin" escape hatch at this layer.
**Reason:** Cross-tenant reads are the one failure this platform cannot recover from — a leaked colleague photo or a rival company's survey answers. Such leaks are almost always introduced by a convenience method. Making the tenant an unavoidable parameter turns the mistake from a judgement call into a type error. Indexing `tenant_id` first also means the isolation predicate is the access path, so nobody is ever tempted to drop it for speed.
**Rejected:** Row-level security policies (genuinely good, and a fine future addition — but silently *adding* a second enforcement mechanism while the first is unproven makes failures harder to reason about; revisit once the layer has tests), a request-scoped "current tenant" global (implicit state that a background job or a test can forget to set), scoping only at the route (the layer beneath it then has no opinion, which is where a second caller goes wrong).

## D-077 — Transaction callbacks receive a bound handle, and nesting is refused
**Date:** 2026-11-29
**Decision:** `db.transaction(fn)` passes `fn` a `Db` whose queries go through the driver's transaction handle. Calling `transaction` inside a transaction throws.
**Reason:** The first implementation passed `this` to the callback, which deadlocks on PGlite: the outer connection is held by the open transaction and the inner query waits on it forever. It presented as every test in the file timing out at 30 s, which is exactly how this class of bug shows up in production too. Nesting is refused rather than silently promoted because a nested call that appears to commit but does not is worse than a loud error; savepoints are the correct mechanism and no caller needs them yet.
**Rejected:** Passing `this` (deadlocks — the bug this decision exists to prevent), silently joining the outer transaction (hides a caller's intention to have an independent unit of work), savepoints now (machinery with no consumer).

## D-078 — Refresh tokens rotate, and reuse of a rotated token revokes the whole family in both directions
**Date:** 2026-11-29
**Decision:** The refresh token is an opaque 32-byte random value in an httpOnly cookie, stored only as a SHA-256, and replaced on every use. Each rotation records its parent. Presenting a token that was already used revokes every token in that family — ancestors *and* descendants — and reports `reused`.
**Reason:** Rotation is what bounds the value of a stolen refresh token: the thief's copy dies the first time the legitimate client refreshes. Detecting the theft is only useful if the response actually ends the session, and the first implementation walked the chain backwards only. That left the *successor* live, which is precisely the token an attacker who is refreshing alongside the real client would be holding. The test that caught it asserts the legitimate client's token also stops working, and the fix is a pair of recursive CTEs (one up, one down) in a single statement so a family cannot be half-revoked.
**Rejected:** A single long-lived refresh token (a stolen token stays useful for its whole lifetime), rotation without reuse detection (turning an attack into a logout race the victim always loses), walking only ancestors (the bug above), deleting instead of revoking (no record of why a session ended, and no way to tell reuse from expiry).

## D-079 — Login failures are indistinguishable, including in time
**Date:** 2026-11-29
**Decision:** An unknown email, a wrong password and a locked account all verify against a dummy Argon2id hash before failing, and all three report the same thing to the client. The only difference is a `retryAfterMs` on a locked account, which is not an enumeration oracle because it requires the right password to distinguish from a wrong one.
**Reason:** Argon2 at these parameters costs tens of milliseconds; a missing-user short-circuit costs under one. Without the dummy hash the endpoint is a fast oracle for "does this person work at this company", which is a privacy question the login form has no business answering. The test compares the two timings with a deliberately generous factor (unknown must be at least a fifth of known) so it fails if the dummy path is removed but does not flake on a loaded CI machine.
**Rejected:** A generic "invalid credentials" message with an early return (the timing still leaks), constant artificial delay (adds latency to every login to hide one branch), CAPTCHA-first login (hostile to the common case).

## D-080 — Lockout starts at five failures, and the wait doubles from thirty seconds
**Date:** 2026-11-29
**Decision:** Fewer than five consecutive failures never lock. The fifth locks for 30 s; each further failure doubles it, capped at 15 minutes. A successful login resets the counter to zero. `locked_until` is stored on the row rather than recomputed on read.
**Reason:** A person who mistypes their password twice at a conference must not be locked out of their own event, so the curve is gentle at first; online guessing is hopeless within a handful of attempts. Storing the deadline means a restart or a clock adjustment cannot silently clear a lockout, and the value is auditable in the row rather than inferred. Resetting on success matters: a counter that only ever grows locks out a user who mistyped once a day for a week.
**Rejected:** Locking on the third failure (too aggressive for a shared laptop at a conference), a flat 15-minute lock from the first threshold (punishes typos and invites a support call), exponential backoff with no cap (an account can be locked out for a day by one attacker).

## D-081 — Access tokens are stateless JWTs; the tenant is a claim, and the principal is re-read per request
**Date:** 2026-11-29
**Decision:** The access token is a short-lived JWT carrying `sub` (user id), `tid` (tenant id), `role`, `email` and `name`. Routes authenticate from it with no database read; anything that changes identity (deleting a user, changing a role) also revokes the refresh family so a new access token cannot be minted. `principalFor` exists for the routes that do need the current row.
**Reason:** A database read on every request would put Postgres in the path of every page load in the admin UI for information the token already carries, and the token's short life bounds the damage from a stale claim. The revocation coupling is what keeps that safe: an access token can outlive a role change by minutes, but no *new* access token can be obtained, and the refresh rotation is the mechanism that decides that.
**Rejected:** A database lookup per request (correct but expensive for a value that changes rarely), a long-lived access token (then "short TTL" is a fiction and revocation stops mattering), session ids in Redis (that is what P10's Redis work would be for, and this keeps the admin API working without Redis).

## D-082 — The refresh cookie is `httpOnly`, `sameSite=lax`, scoped to `/api/auth`
**Date:** 2026-11-29
**Decision:** The cookie is `httpOnly`, `sameSite=lax`, `path=/api/auth`, `secure` when not in development, with a 30-day lifetime.
**Reason:** `httpOnly` keeps the token out of reach of any script, which is the whole point of not putting the refresh token in `localStorage`. `lax` rather than `strict` because the reset-password link arrives from an email and a strict cookie makes that flow appear broken; `lax` still blocks cross-site state-changing POSTs. Scoping the path to the auth routes means the cookie is not attached to ordinary API calls, so it cannot be captured by a request-log or referrer mistake in a route that had no business seeing it.
**Rejected:** `localStorage` for the refresh token (one XSS away from a permanent account takeover), `sameSite=strict` (breaks the emailed reset link), a cookie on `/` (sent with every request for no benefit), a session cookie with no expiry (the admin closes the browser and is signed out mid-event).

## D-083 — Results are recorded automatically, and a recording failure never breaks a game
**Date:** 2026-11-29
**Decision:** `GameSession` takes an optional `ResultsRecorder`. It is called on start and on finish; both calls are wrapped so a rejection reaches an `onPersistenceError` callback and nothing else. `finishSession` is idempotent: finishing an already-finished session changes nothing and reports success.
**Reason:** A party game that stops mid-event because a database hiccuped is a worse product than one that loses a row. The game is the thing the room is watching; the record can be reconstructed from logs, the laugh cannot be reconstructed from a spreadsheet. Idempotence is the matching requirement: a retry after a timeout must not double the leaderboard.
**Rejected:** failing a game when the database is down; a queue with retries (a retry queue whose consumer does not exist is just a slower way to lose the data); deriving results later from the event log (there is no event log to derive them from, and adding one is P10's job).

## D-084 — The admin is a dense data tool, not a party surface
**Date:** 2026-11-29
**Decision:** The admin uses small type, tight rows and information-dense screens, with its own local primitives in `apps/web/src/admin/ui.tsx` rather than additions to the design-token package. The event wizard is the one screen that gets room to breathe.
**Reason:** An organiser uses the admin at a desk, before an event, usually in a hurry, and mostly wants to see many things at once and change one of them precisely. The player UI's large-and-sparse language is wrong for that job — it trades information density for glanceability across a noisy room, which is not the constraint here. Keeping the primitives local stops the player bundle growing components it never renders.
**Rejected:** reusing the player components throughout (they are the wrong tool and would force compromises in both directions); a component library (another dependency for eight screens); a calendar-first event list (events are few and the questions are "what's next" and "which is a draft", which a date-sorted table answers at a glance and a month grid hides).

## D-085 — Cross-tenant probes answer `404`, never `403` or an empty `200`
**Date:** 2026-11-29
**Decision:** A request for a resource that belongs to another tenant is answered exactly as for one that does not exist: `404` with an identical body. This was found to be violated by `GET /api/admin/sessions/:id/results`, which answered `200 {"results":[]}` for a foreign session, and is now enforced there and in `findSession`.
**Reason:** The rows never leaked — every query is tenant-scoped — but the *answer* differed from the one for a nonexistent id, which confirms the id exists in some other tenant. That is an existence oracle, and it is exactly the kind of leak that is invisible in a row-level test. Making the two answers byte-identical removes it without a second code path.
**Rejected:** `403 Forbidden` (it says "this exists, just not for you", which is the leak); an empty `200` (same leak); answering `404` only for obviously-foreign ids (there is no way to know that without the lookup, which is the thing that must not differ).

## D-086 — Event game settings are validated against the engine's own schemas, partially
**Date:** 2026-11-29
**Decision:** `admin/game-config.ts` validates the `games` array of an event using each game's real config schema, via a `PARTIAL_SCHEMAS` map for games whose schema requires inline content. Bluff's `prompts` are required by `bluffConfigSchema` but are not part of event settings, so the event path uses `.omit({ prompts: true })` and merges through `contentOnly()`.
**Reason:** A hand-written copy of the rules would drift from the engine, and the drift would show up as an event that saves fine and then fails to start in front of a room. Deriving from the engine means one source of truth. The exception exists because one game's schema legitimately covers both settings and content; special-casing it explicitly is honest, whereas loosening the engine schema to accommodate the admin would weaken the game's own validation.
**Rejected:** duplicating the bounds in the admin; making `prompts` optional in the engine schema; allowing events to carry inline content for every game (the phase says content comes from packs).

## D-087 — The demo seed is re-runnable and creates a new tenant rather than a no-op
**Date:** 2026-11-29
**Decision:** `pnpm seed:demo` picks `acme`, then `acme-2`, `acme-3` and so on, and prints fresh credentials.
**Reason:** Someone re-running the seeder wants a clean demo, and a silent no-op is indistinguishable from a failure — the worst outcome for a tool whose entire job is to make a state appear. A new tenant is unambiguous and costs nothing.
**Rejected:** failing on a second run (unhelpful); quietly returning the existing tenant (looks like success, changes nothing); `--force` wiping data (one typo from destroying a real tenant's content).

## D-088 — The admin API is mounted only when a database is configured
**Date:** 2026-11-29
**Decision:** `buildApp` takes an optional `db`. Present, it mounts the admin routes and wires the results recorder; absent, the server is the realtime game alone.
**Reason:** The realtime game is a standalone product and every test predating P9 constructs it with no database at all. Making the database mandatory would have forced a fixture change into dozens of tests for no benefit, and a deployment with no Postgres should not serve routes that can only answer 500.
**Rejected:** always mounting and returning `503` from each route (more code, same effect, and it advertises an API that is not there); a separate admin process (a second deployment to operate for no gain yet).

## D-089 — The tenant slug is resolved to an id lazily, per room, and cached
**Date:** 2026-11-29
**Decision:** A room stores the slug it was created with. When a game finishes, the recorder resolves that slug to a `TenantId` once and caches the answer per slug, including a negative answer.
**Reason:** The slug is what a QR code and a link carry, but the database keys everything by id. Resolving per finished game would add a lookup to every game and would still be wrong for a room created before a rename. Caching a negative answer matters as much as a positive one: a casual room with no tenant must not retry a lookup forever.
**Rejected:** storing the id on the room at creation (requires a database read on a path that currently needs none, and breaks rooms created before the tenant existed); resolving per finish with no cache.

## D-090 — The admin client refreshes once on `401` and collapses concurrent refreshes
**Date:** 2026-11-29
**Decision:** On a `401`, the client refreshes the access token once and replays the request. Concurrent refreshes share a single in-flight promise.
**Reason:** Access tokens last 15 minutes, so a `401` during a working session is usually expiry, not a sign-out. But refresh tokens rotate, and two parallel refreshes would have one replay a spent token, revoke the whole family (D-078) and sign the user out for the crime of loading two panels at once. One shared promise makes that race impossible.
**Rejected:** a refresh timer (clocks drift, tabs sleep, and it refreshes tokens nobody is using); `localStorage` for the refresh token (D-082 rejects it for good reasons); no retry (every 15 minutes, a visible error).

## D-091 — The wizard mirrors numeric bounds for feedback; the server stays the authority
**Date:** 2026-11-29
**Decision:** `event-wizard-screen.tsx` carries a copy of each game's numeric bounds for instant field-level validation. The server validates again with the real schema and its answer wins.
**Reason:** The user should see "At most 50" while the value is still in the field, not after a round trip. That requires a client-side copy, and a copy can drift. The drift is bounded and acceptable here because the server's rejection surfaces in the same place the client's would — the worst case is a stale message, never an invalid event. The browser check asserts the live path works.
**Rejected:** server-only validation (a round trip per keystroke, or none until submit); shipping the Zod schemas to the client (pulls the whole engine into the player bundle, and the player must never download the admin's validation rules).

## D-092 — Accessibility checks resolve an element's name the way a screen reader does
**Date:** 2026-11-29
**Decision:** The admin's accessibility audit resolves accessible names through `aria-label`, then `aria-labelledby`, then `label[for]`, then an ancestor `<label>`. It never takes an input's `textContent` as its name.
**Reason:** The first version did take `textContent`, which is the empty string for an input, so `??` never fell through to the label and every correctly-labelled field was reported as unnamed. An accessibility check that cries wolf is worse than no check: it trains the reader to ignore it. The labels were right all along; the checker was wrong.
**Rejected:** a full axe run here (that is P12's job; this is a focused blocker set); trusting a passing result without proving the check can fail (the fix was validated by watching it report the same fields as unnamed *before* the lookup order was corrected).

## D-093 — Navigation to the admin is a lazy subtree with its own gate
**Date:** 2026-11-29
**Decision:** `/admin/*` is a separate route subtree wrapped in `AuthProvider`, with every screen lazily imported. Nothing inside renders until the session state is known.
**Reason:** A player on hotel wifi should not download the CSV importer, the contrast maths and five screens before the room code appears; the admin chunks come out at 1.8–7.8 kB each and are never fetched by a player. Gating before render means a signed-out visitor never sees a flash of the dashboard and a signed-in one never sees the login form.
**Rejected:** eager imports (a heavier player bundle); rendering the shell and gating inside it (the flash); a separate admin build (a second deployment and a second set of env for one product).
## D-094 — Event-loop lag is measured with a self-re-arming timer, not monitorEventLoopDelay
**Date:** 2026-11-29
**Decision:** The sampler schedules one timer per resolution interval and compares each firing against when it was expected, keeping a 10 s rolling window of samples. The first tick only establishes a baseline.
**Reason:** perf_hooks.monitorEventLoopDelay was the obvious choice and was tried first. It coalesces missed timer firings, so a deliberately blocked 120 ms loop was reported as a max of 16.1 ms. It reports repeated short stalls correctly (eight 25 ms blocks gave p90 40.4 ms), which is exactly the jitter that does not page anyone, while hiding the long block that does. An alert built on it stays quiet through the incident it exists to detect. The startup guard exists because the seeded expectation charged process-startup time to the loop and reported an idle server as spiking to 738 ms.
**Rejected:** monitorEventLoopDelay (silently under-reports long stalls, which is the failure mode that matters); measuring only max (a single hitch pins the metric forever, so the rolling window is kept).

## D-095 — Only room-state frames coalesce under backpressure; discrete frames are never dropped
**Date:** 2026-11-29
**Decision:** When a socket's outbound buffer exceeds OUTBOUND_HIGH_WATER_BYTES, a pending state.snapshot / state.delta / stroke frame for that socket is replaced rather than queued. Acks, error frames and game events are always sent.
**Reason:** Room state is a coalescing stream: if two states are pending, the newer one is strictly more useful and the older one describes a world that no longer exists. An ack or an error is not; dropping one leaves the client waiting forever or unaware it was refused. Replacement is bounded by construction (one pending frame per socket per event), so the buffer cannot grow without limit.
**Rejected:** Dropping everything under pressure (loses acks and errors); unbounded queueing (the memory blow-up this exists to prevent); a fixed send-rate cap (adds latency to frames that are not the problem).

## D-096 — app.close() disconnects clients from a preClose hook
**Date:** 2026-11-29
**Decision:** A Fastify preClose hook calls closeIdleConnections, closes the gateway (which disconnects sockets), and then destroys remaining connections after a short delay.
**Reason:** Fastify's close() stops accepting connections and then waits for open ones to drain. A live WebSocket never drains on its own, so closing a server with anyone still on the page hung indefinitely. Measured, not theorised: docker stop mid-event would have waited out SHUTDOWN_GRACE_SECONDS and then been killed, losing whatever the shutdown hook wanted to flush. Disconnecting from an onClose hook is not sufficient: measured directly, Fastify has already begun waiting by the time onClose runs, so the hook's work lands too late.
**Rejected:** Relying on the shutdown grace timer (turns every stop into a kill); calling gateway.close() from the exported close() helper only (anyone holding the Fastify instance can call app.close()).

## D-097 — Rate limits are keyed per (address, room), and room creation and game starts have their own budgets
**Date:** 2026-11-29
**Decision:** Joins are limited per (IP, room code) at 600/min; room.create has a separate 120/min per IP; game starts have their own configurable per-IP budget (default 300/min).
**Reason:** A party is the one situation where hundreds of people share a single public address: the venue wifi NATs all of them, as does a home router or an office. Keying the join limiter on the IP alone meant the 31st guest to scan the QR code was rejected. The same flaw made room creation and game starts (originally 10/min) collide with joins for no reason. Changing the budget also proves the limits are genuinely configurable, which is the phase requirement.
**Rejected:** Per-IP limits with a higher constant (still a single bucket for the whole venue, and no protection per room); no limits at all (a curl loop can exhaust the process).

## D-098 — Room, socket and player counts are read at scrape time, not written by a timer
**Date:** 2026-11-29
**Decision:** The /metrics handler reads manager.size(), the gateway's socket count and the connected-player count directly. The 30 s cleanup timer no longer writes activeRooms.
**Reason:** The gauges had been written by the cleanup timer, and two of them were never written at all, so a dashboard displayed 0 rooms and 0 players while 201 sockets were connected. A monitoring surface that silently reports zero is worse than no monitoring surface, because it is believed. Reading at scrape time is exact and cannot go stale.
**Rejected:** Keeping the timer and adding the missing writes (still up to 30 s stale, and still easy to forget again); computing on a shorter interval (steady tick cost for no accuracy gain).

## D-099 — Room broadcasts are coalesced to at most one per room per tick
**Date:** 2026-11-29
**Decision:** Joins and disconnects call scheduleBroadcast(room), which sets a pending flag and emits on the next setImmediate. The room is re-fetched inside the callback so a room that ended in between is not broadcast.
**Reason:** A join storm is N joins each wanting to tell N members. Every one of those broadcasts described an intermediate roster nobody would ever look at: by the time the frame was serialised another player had joined. Measured at 200 players dropping simultaneously, disconnecting broadcast synchronously per socket and produced a 2.5 s event-loop stall that every connected player experienced as a freeze. Coalescing turned that into one broadcast of the final roster (42 ms max lag).
**Rejected:** Broadcasting synchronously (the stall); a fixed debounce timer (adds latency to the first join in a quiet room, which is the common case).

## D-100 — A join projects the room once, and the snapshot and the delta baseline share it
**Date:** 2026-11-29
**Decision:** emitSnapshotTo builds the room projection once and passes it to buildSnapshotMessage as roomPayload, then stores the same object as the socket's delta baseline. buildSnapshotMessage's roomPayload option is what makes this possible; without it the caller would project twice.
**Reason:** Every join used to call toRoomPayload twice: once inside the snapshot and again for the delta baseline. That doubled the cost of every join and was the dominant remaining cost of a 200-player return (163 ms peak). The two projections were always identical, so the second was pure waste.
**Rejected:** Caching projections in the manager keyed by stateVersion (a cache to invalidate, for one call site that already has the value in hand).

## D-101 — Every game module implements endGame, and Survey Showdown was missing it
**Date:** 2026-11-29
**Decision:** Survey gained case 'endGame' returning phase 'finished' with a null deadline, plus a regression test asserting the transition from the start phase and from mid-round.
**Reason:** Survey was the only game with no endGame case, so a host ending a Survey game was told the command was unavailable and the room stayed locked in in_game forever: no other game could be started in it. The P10 soak found it by cycling every game through one room, which is a path no per-game suite exercises.
**Rejected:** Handling endGame centrally in the runner by forcing the module state (each module owns what finishing means, and several do bookkeeping on the way out); leaving it to each game's own suite (which is exactly what missed it).

## D-102 — A rejected game config returns the runner's message, not just the code
**Date:** 2026-11-29
**Decision:** The 400 for INVALID_GAME_CONFIG includes the message the module produced.
**Reason:** The runner already captured which field was wrong, and the route discarded it, so a host got INVALID_GAME_CONFIG and nothing else. It cost real debugging time during P10: the actual reason ('No approved submissions yet') was invisible from outside. The text is host-supplied validation output and never contains server internals.
**Rejected:** Returning only the code (unactionable for the host); returning the raw ZodError (leaks schema paths and is not stable across versions).

## D-103 — The soak spawns the server as a child process instead of running it in-process
**Date:** 2026-11-29
**Decision:** scripts/soak.mjs spawns apps/server/dist/index.js and reads lag from its /metrics; the test process only runs bots.
**Reason:** When the chaos suite ran the server in-process with 200 client sockets, the lag sampler measured the test's own work as well as the server's. Constructing and tearing down Socket.IO clients dominated the loop, and the server looked like it was stalling while it was idle. A 30-minute soak with 300 bots would have been meaningless that way.
**Rejected:** Running in-process for simplicity (measured the wrong thing); an external load tool (not available here, and P12 covers k6/artillery).

## D-104 — The soak shortens room TTLs so cleanup is exercised, and excludes Guess the Colleague
**Date:** 2026-11-29
**Decision:** The soak sets ROOM_IDLE_TTL_SECONDS=120, ROOM_ENDED_TTL_SECONDS=60 and ROOM_CLEANUP_INTERVAL_SECONDS=10, then asserts the room count plateaus rather than climbing. Guess the Colleague is out of the cycle because it refuses host-supplied entries; the per-game assertion makes that exclusion explicit.
**Reason:** With production defaults (idle 3 h, ended 30 min) a 30-minute soak retains every room it ever created by design, so heap measured 'how many rooms does this run create' rather than 'does anything leak'. The defaults are the right production choice because players come back after a wifi drop, so they are overridden in the harness rather than changed. Guess the Colleague refuses invented colleagues by design, and its E2E suite covers the approval path end to end.
**Rejected:** Changing the production defaults (breaks rejoin-after-drop); asserting room count without a shortened TTL (fails for the correct behaviour, as an early version did).
## D-105 — Every connection carries a correlation id, and HTTP echoes its request id
**Date:** 2026-11-29
**Decision:** Each socket mints a `correlationId` (UUID) at handshake, stored on its context and copied onto every log line written while handling that socket's frames — connect, disconnect, and any thrown intent, alongside `opId`, `playerId` and `roomCode`. HTTP responses carry the Fastify request id back as an `x-request-id` header.
**Reason:** P10's brief asks for pino logs with correlation ids, and this was initially missed: `genReqId` existed for HTTP, but the socket path — which carries essentially all of a party's traffic — logged only `socketId`. A socket id changes on every reconnect, so it cannot tie a player's history together, and a stack trace from a room of 300 was untraceable to a person or an action. Echoing the request id means a user can quote something an operator can grep, and a client-side error report can be joined to the server log.
**Rejected:** reusing `socketId` as the correlation id (changes on reconnect, which is exactly when you need to follow a player across events); a per-process counter (collides across restarts and across replicas); threading the id through every call signature (the context already travels with the socket).

## D-106 — The opId is lifted off the raw frame before validation
**Date:** 2026-11-29
**Decision:** handleFrame reads `opId` from the raw incoming object before calling parseClientMessage, and attaches it to the error frame when validation fails.
**Reason:** A schema rejection is still a rejection of a specific intent, and the client is awaiting that opId. Reading it after parsing meant a failed frame had no opId to attach, so the error frame carried no correlation, the client promise never settled, and the UI spun forever on a name that was merely too long. Found by the P11 XSS corpus, which pushed deliberately-invalid names and waited for a rejection that never arrived. The value is untrusted and is only ever echoed back to the same socket, never logged as trusted or used for routing.
**Rejected:** omitting the opId on validation failures (the current behaviour, and the bug); timing out on the client (turns a clear error into a mystery).

## D-107 — Every display name goes through validateDisplayName, including the host
**Date:** 2026-11-29
**Decision:** The fresh-join path and room creation both call `validateDisplayName` from `@party/protocol`, which applies the character set and the 20-character cap. Room creation falls back to "Host" rather than failing when the name is unacceptable.
**Reason:** The schema was written in P1 and then never called: room-manager checked only a minimum length. A 25-character script tag was accepted as a player name, defeating the rule that existed specifically to keep the projector readable and to stop angle brackets and braces reaching a big screen. React escaped it, so nothing executed, but a control that is defined and not applied is worse than no control because it reads as protection. The fallback keeps room creation working for a client that sends nothing, which is a different question from whether a name it did send is acceptable.
**Rejected:** rejecting the whole room creation (breaks a client that omits hostName, and the host can rename); trimming to 20 characters (silently changes the name the user chose).

## D-108 — The chaos suite runs its server in a separate process
**Date:** 2026-11-29
**Decision:** scripts/chaos.mjs spawns apps/server/dist/index.js as a child process. Scenarios needing their own instance, or one whose snapshot store fails on demand (redis, restart), still build it themselves.
**Reason:** Running the server in-process put it on the same event loop as the 200 Socket.IO clients of the storm scenario, so the client work was charged to the server. The storm measured 8.1 s for a return that takes 119 ms against a real server, and the loop-lag check failed at 240 ms where the real figure is 27 ms. The soak was already fixed this way (D-103); the chaos suite was not, and the in-process run is why the storm number never settled across repeated runs on the development machine.
**Rejected (again):** running in-process for convenience (measures the test harness, not the server).

## D-109 — A single-port Node gateway serves web and API together for this deployment
**Date:** 2026-11-29
**Decision:** scripts/serve.mjs serves apps/web/dist and proxies /api/*, /socket.io/* and /metrics to the game server, applying security headers to everything it serves. Docker Compose still uses nginx.
**Reason:** The deployed host has no nginx, and one origin is what makes cookies, the CORS allow-list and the WebSocket upgrade simple: the browser never sees a second host. Path traversal is resolved and compared against the web root and answers 400; hashed assets are cached for a year while index.html, sw.js and the manifest revalidate, so a deploy actually reaches people.
**Rejected:** installing nginx on the host (a second service to keep alive for one static directory); running vite preview (serves whatever is in dist with no security headers and no API proxy).

## D-110 — Load tests use personas, not identical well-behaved clients
**Date:** 2026-11-29
**Decision:** `scripts/load.mjs` allocates four personas deterministically from the player index: 50% fast, 30% slow, 15% flaky (drops and rejoins with its session token), 5% malicious (null payload, intent flood, duplicate answer), with malicious capped at 12 so it cannot swamp a small run.
**Reason:** A load test of identical clients that answer instantly measures something no room ever does. The flaky persona is the reconnect path under continuous load rather than in one burst; the slow persona is what produces the tail latency that p50 hides; the malicious persona is the only evidence that a hostile player cannot affect the room. Deterministic allocation is what makes a run reproducible, which matters more for a load test than realism in the arrival order.
**Rejected:** random persona allocation (an irreproducible run cannot be bisected); one uniform client (cheapest to write, and measures the happiest path only).

## D-111 — Survey and draw are not load-tested for throughput
**Date:** 2026-11-29
**Decision:** The load tool covers trivia and bluff. Survey and draw are excluded, and the report says why rather than reporting a misleading number.
**Reason:** Only a team captain may buzz and only the chosen drawer may stroke, so the intent path carries one player per round while the rest of the room holds a socket and receives snapshots. A p99 computed from one speaker's retries would be fiction. Their rules are covered by their own E2E suites, and their load is socket count and snapshot fan-out, which `/metrics` reports directly.
**Rejected:** driving the room into a role for every player (survey has no such phase; draw has one drawer by definition — the game is designed this way and the test should say so).

## D-112 — No coverage-percentage gate; the layer inventory takes its place
**Date:** 2026-11-29
**Decision:** `docs/TESTING.md` records each test layer, what it has actually caught, and the known gaps. There is no numeric coverage threshold enforced anywhere.
**Reason:** A coverage number does not say which lines are uncovered, and on a codebase this size enforcing one mostly produces tests that call functions to raise it. A list of ten real defects with the layer that found each is a stronger claim than 81%, and it is falsifiable. If a gate is added later, it should be a ratcheting floor on `apps/server`, where the cost of a miss is highest.
**Rejected:** a blanket 80% threshold (measurable, and would have caught none of the ten listed defects — all of them were found by a scenario, not by a line count).

## D-113 — Docker Compose is the reference deployment; the Node gateway is the live one
**Date:** 2026-11-29
**Decision:** `infra/docker-compose.yml` is the documented path for a new deployment and was verified end to end on a real host. The live site keeps `scripts/serve.mjs` because that host has no nginx.
**Reason:** Compose gives Postgres, Redis, the server and nginx as one unit with health checks, which is what a new deploy should get. The Node gateway exists because Docker was not available when the deployment was first stood up, and it has since proved itself: two processes and ~200 readable lines. Keeping both honest means documenting which one is actually serving traffic, and verifying the other rather than assuming it works.
**Rejected:** migrating the live site to Compose for consistency (risk for no user-facing gain — it would be a change to a working production path to satisfy a diagram).

