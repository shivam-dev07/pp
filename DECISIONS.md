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
