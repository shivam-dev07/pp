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
