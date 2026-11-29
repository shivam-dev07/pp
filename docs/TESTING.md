# Testing

How the platform is tested, what each layer is for, and what is deliberately not covered.

The suite is layered on purpose. Each layer exists because something slipped through the one below it,
and the notes say what.

---

## 1. The layers

| Layer | Command | Count | Runs in | Catches |
| --- | --- | --- | --- | --- |
| Unit and integration | `pnpm test` | 580 server, 3 web files, engine and protocol suites | Every commit | Logic, state machines, protocol schemas |
| End-to-end, real browser | `pnpm test:e2e` and `test:trivia`, `test:bluff`, `test:survey`, `test:draw`, `test:colleague` | One suite per game | Every commit | The game actually being playable |
| Admin | `pnpm test:admin` | 25 checks | Every commit | Tenant isolation, RBAC, the admin API over HTTP |
| Security | `pnpm test:xss` | 20 checks | Every commit | Hostile input reaching a display field |
| Reliability | `pnpm test:chaos` | 29 checks | Before a release | Reconnect storms, Redis loss, host refresh, restart |
| Soak | `pnpm test:soak` | 9 checks, 4–28 min | Before a release | Leaks, drift, lag under sustained load |
| Load | `pnpm test:load` | 100/300/500 players | Before a release | Throughput and latency at the room cap |
| PWA | `pnpm test:pwa` | — | Before a release | Installability, offline shell, service worker |
| Lighthouse | `pnpm test:lighthouse` | — | Manually | Performance budget on the real build |
| Accessibility | `pnpm test:a11y:styleguide` | — | Manually | Contrast, focus order, tap targets in the styleguide |
| Tokens | `pnpm check:tokens` | — | Every commit | Raw hex colours leaking past the token layer |

`pnpm verify` runs format, typecheck, lint, token check, unit tests and the build — the gate for a commit.
The browser, reliability and load layers are separate because they need ports, a build, and minutes
rather than seconds.

---

## 2. What each layer has actually caught

A test suite is only worth its runtime if it has found something. These were all found by a test, not by
reading code:

| Found by | Defect |
| --- | --- |
| Soak | Survey never implemented `endGame`, so the room stayed `in_game` forever and no other game could start in it |
| Reconnect storm | Join rate limiting keyed on IP alone rejected the 31st guest at a venue, where everyone shares one NAT |
| Unit | Trivia accepted answers after the deadline had passed, awarding points for a question already shown on screen |
| Chaos | Host refresh lost the in-progress game and fell back to the lobby |
| XSS corpus | A rejected frame carried no `opId`, so the client's promise never settled and the UI spun forever |
| XSS corpus | `displayNameSchema` was never called: the 20-character cap and character set did not apply to joining players |
| Load tooling | A game starts in `intro`; a load test that skips the facilitator's `start` measures its own mistake |
| Load tooling | The room cap counts the host's seat, so "500 players" is 499 guests |
| Playwright/E2E | Draw's stroke batching dropped the first point of a stroke that began mid-frame |
| Lighthouse | The hero image shipped unscaled at 2.4 MB |

---

## 3. Coverage

There is no coverage percentage gate. Stated plainly: a number that says 81% does not say which 19% is
the authentication check, and enforcing one on a codebase this size mostly produces tests that call
functions to raise the number.

What stands in its place:

- **Every game module has its own E2E suite** that plays a full round through a real browser.
- **Every protocol message type** has a schema test, and the schema tests are exhaustive over the
  message union (a new type without a schema fails to compile).
- **Every failure mode in `docs/RELIABILITY.md`** has a chaos scenario.
- **The input boundary is fuzzed by corpus** in `scripts/xss.mjs`, which is the one place a percentage
  would be misleading: what matters is that the corpus covers the *shapes* of attack, not the lines.

If a coverage gate is wanted later, the place to add it is `apps/server`, where the failure cost is
highest, and it should be a floor that ratchets rather than a target.

---

## 4. Device matrix

The product is used on phones in landscape, a host laptop, and a projector. Verified sizes:

| Device | Viewport | Why it matters |
| --- | --- | --- |
| Small phone | 360 × 800 | The narrowest common Android; the join screen and the answer grid must not scroll horizontally |
| iPhone SE | 375 × 667 | The shortest common phone; the answer grid must fit without vertical scroll during a question |
| Pixel 7 | 412 × 915 | The common Android baseline |
| iPad | 820 × 1180 | Tablets in a meeting room, usually portrait |
| Host laptop | 1366 × 768 | The facility console, which is the densest screen |
| Projector | 1920 × 1080 | The room display: everything must be legible from the back of a room |

Rules that follow from this, enforced by the layout tests and the visual snapshots:

- No screen requires horizontal scroll at 360 px.
- The answer grid is a 2 × 2 at phone widths and 2 × 2 at projector widths — never a 4 × 1, which puts
  the fourth option below the fold on a phone.
- Tap targets are at least 44 px.
- Text that a player must read mid-game (the question, the timer remaining) is at least 18 px on a
  phone.

---

## 5. Known gaps

- **No CI pipeline.** Every command here is run by hand. `pnpm verify` is the commit gate by convention,
  not by enforcement. Adding a pipeline is the single highest-value infrastructure change available.
- **Docker Compose is unverified** on a machine without Docker; the deployment path that was actually
  exercised is `scripts/serve.mjs` plus the process supervisor.
- **Survey and draw are not load-tested for throughput.** Only a captain may buzz and only the drawer
  may stroke, so the intent path carries one player per round; their load is socket count and snapshot
  fan-out, which `/metrics` reports. Their rules are covered by E2E.
- **No cross-browser run.** Chromium only. Safari's WebSocket behaviour on iOS is the most likely place
  for a surprise, and it is not covered.
- **Visual regression is snapshot-based, not perceptual.** A one-pixel shift fails a snapshot that no
  human would notice, and a colour change that a human would notice may pass if it lands in an
  un-snapshotted region.
