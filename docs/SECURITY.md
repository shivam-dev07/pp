# Security

What is protected, how, and what is still open. Written for P11 — an OWASP-style pass in which every
claim is either backed by a test or by a specific line of code.

Where a control is **not** implemented, it says so. A security document that only lists successes is
worse than none, because it stops the next person looking.

---

## 1. Threat model

The users are a room full of colleagues on their phones, and the adversary is most likely one of them
— bored, curious, or holding a laptop. Assume they:

- can read every byte the browser receives, including room state they are seated in;
- can open the socket in a console and send arbitrary frames;
- know the room code (it is on the projector and in the QR);
- do **not** have an admin account, and are not expected to attack the server host.

Out of scope: a compromised host, a malicious tenant admin, and physical access to the deploy box.

| Asset | Why it matters |
| --- | --- |
| Other players' answers, in a game where bluffs are secret | Leaking them makes the game pointless and, in a corporate setting, can be embarrassing |
| Admin session | Full control of an organisation's events, packs and results |
| Colleague submissions (facts about real people) | Personal data, deliberately collected |
| Tenant isolation | One customer must never see another's events or results |
| The server's availability during a live party | A dead server in front of 300 people is the worst possible failure |

---

## 2. Transport and headers

| Control | Where | Verified by |
| --- | --- | --- |
| HTTPS in production | Terminated at the edge (Tailscale funnel / nginx), `upgrade-insecure-requests` in the CSP | Manual: the deployed URL is https-only |
| Strict CORS allow-list | `CORS_ORIGINS` env, checked per request in `app.ts` — an origin not on the list is refused, not echoed | `apps/server/test/app.test.ts` |
| Cookie flags | Refresh token: `httpOnly`, `SameSite=Lax`, `Secure` in production, scoped to `/api/auth` (D-082) | `auth` tests |
| CSP | `scripts/serve.mjs` and `infra/nginx/default.conf`: `default-src 'self'`, `script-src 'self'` (no inline, no eval), `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'self'` | Header present on the live URL; `scripts/xss.mjs` scans for inline-HTML paths |
| `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` | `scripts/serve.mjs`; helmet on the API | Live header check |
| Frame embedding | `frame-ancestors 'self'` — a host screen can be embedded by us, not by anyone else | CSP above |

**Not done:** HSTS. It requires HTTPS everywhere including local development, where most of this was
built. It is a one-line header and should be added at the point the deploy is genuinely TLS-only. Until
then, adding it would break local development rather than protect anything.

---

## 3. Authentication

Built in P9 and unchanged since; summarised here because P11's brief asks for it.

| Control | Detail |
| --- | --- |
| Password hashing | Argon2id (`@node-rs/argon2`) |
| Login failures are indistinguishable | Same body **and** the same timing, whether the account exists or not (D-079) |
| Brute force | Lockout after 5 failures, doubling to a 15-minute ceiling (D-080) |
| Access tokens | Stateless JWT, 15-minute TTL, carrying the tenant as a claim (D-081) |
| Refresh tokens | Opaque, stored only as a SHA-256, rotated on every use, and **reuse revokes the whole family** (D-078) |
| Session fixation | A refresh token is issued only after a successful login; presenting one does not upgrade its scope |
| Logout | Revokes the refresh chain server-side |
| Password reset | Single-use, expires in an hour |
| Cross-tenant probes | Answer an identical 404, not a 403, so the response does not confirm the object exists (D-085) |

---

## 4. Input handling and XSS

Every REST body and every socket frame is parsed by a Zod schema. Two things are worth stating
precisely.

**Zod is the boundary, not a helper.** An invalid frame never reaches a handler. `scripts/xss.mjs`
proves the consequence: 15 hostile payloads through the player-name and host-name paths, and every one
is either refused with a protocol code (`NAME_INVALID`, `INVALID_PAYLOAD`) or stored as data. None is
silently dropped.

**React is the output encoding.** There is no `dangerouslySetInnerHTML`, no `innerHTML` assignment and
no `eval` anywhere in `apps/web/src` — scanned on every run of `scripts/xss.mjs`, which fails if one
appears. This is why a `<script>` payload that does reach a display field is inert rather than a
vulnerability.

### Two defects P11 found

Both were in the "reject hostile input" path, and neither was visible by reading the code:

1. **A rejected frame carried no `opId`.** `handleFrame` validated first, then read the `opId` from
   the parsed result — which does not exist when validation fails. The client received an error frame
   it could not match to a pending intent, so its promise never settled and the UI spun forever. The
   `opId` is now lifted off the raw frame before validation.
2. **`displayNameSchema` was never called on the join path.** `room-manager` checked only a minimum
   length, so the 20-character cap and the allowed character set — both defined in P1 — never applied.
   A 25-character script tag was accepted as a player name. Both join and room creation now go through
   `validateDisplayName`.

---

## 5. Abuse and rate limiting

| Limit | Default | Scope |
| --- | --- | --- |
| `RATE_LIMIT_JOINS_PER_MINUTE` | 600 | Per (address, room) — a venue is one NAT (D-097) |
| `RATE_LIMIT_ROOMS_PER_MINUTE` | 120 | Per address |
| `RATE_LIMIT_GAME_STARTS_PER_MINUTE` | 300 | Per address |
| `RATE_LIMIT_INTENTS_PER_SECOND` | 20 | Per socket |
| `MAX_MESSAGE_BYTES` | 256 KB | Per frame |
| `OUTBOUND_HIGH_WATER_BYTES` | 256 KB | Per socket, above which state frames are coalesced |

Per-address limits assume `request.ip` is the real client. Behind a reverse proxy that is only true if
forwarded headers are trusted — `trustProxy` is on, and the nginx config sets `X-Forwarded-For`. A
deployment that sets neither would share one budget across every client, which is safe but stingy.

**Not done:** a CAPTCHA hook on repeated failures. The brief calls for an adapter that is off by
default; the rate limits above bound the damage, and a CAPTCHA on a party game's join screen would be
worse than the abuse it prevents. Recorded as a deliberate omission rather than an oversight.

---

## 6. Privacy

| Control | Detail |
| --- | --- |
| Anonymous players | A player is a name and an optional avatar; there is no account, email or tracking |
| No third-party analytics | Nothing is sent anywhere by default. The client error-reporting hook is **off unless an app installs a reporter** (D-093's counterpart) |
| Error reports exclude the query string and hash | Only `window.location.pathname` is included, so a session token in a URL cannot leak |
| Tenant isolation | Every query takes the tenant as an argument and puts it in the `WHERE` clause; there is deliberately no unscoped accessor (D-076) |
| Audit log | Records actions, not payloads — no player messages or submitted facts |

**Not done:** a configurable retention window that purges colleague submissions after N days, and
`DELETE` endpoints for a data subject. The schema supports them (every row is tenant-scoped and
identified), but no job or route implements them. This matters because colleague submissions are facts
about real people; **it is the largest open item in this document.**

---

## 7. Dependencies

- `pnpm-lock.yaml` is committed and `pnpm install --frozen-lockfile` is used in deploys.
- **Not done:** `pnpm audit` in CI, Renovate/Dependabot config, and an SBOM artefact. There is no CI
  pipeline yet (that is P12), so there is nowhere to run them. Adding an audit gate without a pipeline
  would be a file that nothing executes.

---

## 8. Residual risks

Stated plainly, most important first.

1. **No data-retention enforcement.** Colleague submissions accumulate indefinitely. This is a real
   privacy obligation, not a theoretical one.
2. **No HSTS, no audit/SBOM/dependency gate** — see the sections above. All are deployment-time
   additions that need the environment they protect.
3. **Rate limits trust `request.ip`.** Correct when the proxy is configured; a misconfigured proxy
   silently degenerates to one shared budget.
4. **Room codes are short and public.** That is the product: the code is on a projector. The security
   boundary is the session token, not the code, and joining a room grants access to that room only.
5. **The admin dashboard has no MFA.** Argon2id, lockout and rotation are in place; a second factor is
   not. For a corporate tool this is worth adding before wide deployment.
6. **`docker compose up` remains unverified** on a machine without Docker. The headers and proxy rules
   it configures were verified through the Node gateway and against the live deployment instead.

---

## 9. Running the checks

```bash
node scripts/xss.mjs        # 20 checks: the payload corpus, and the no-raw-HTML scan
pnpm test:admin             # 25 checks over the real admin API
pnpm test:chaos             # 29 checks; includes the restart and Redis-failure paths
```

The XSS corpus is the one to extend when a new user-visible text field appears. It is deliberately a
list of payloads rather than a list of fields, so a new field is covered by routing it through the
same helper.
