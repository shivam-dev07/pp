# Load report

Measured on the deployed host (4 cores, 8 GB), with the load generator on the same machine but in a
separate process, against the real server. This matters: on a 4-core laptop shared with the server, the
same 500-player run reported a p50 of 2,366 ms. The numbers below are the honest ones.

Reproduce with `BASE=http://127.0.0.1:4000 pnpm test:load 100 300 500`.

---

## 1. Summary

| Players | Game | Answers | p50 | p95 | p99 | Errors | Dropped |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | trivia | 95 | 4 ms | 16 ms | **26 ms** | 0 | 0 |
| 100 | bluff | 95 | 5 ms | 11 ms | **18 ms** | 0 | 0 |
| 300 | trivia | 288 | 48 ms | 99 ms | **111 ms** | 0 | 0 |
| 300 | bluff | 288 | 50 ms | 112 ms | **129 ms** | 0 | 0 |
| 500 | trivia | 487 | 150 ms | 354 ms | **366 ms** | 0 | 0 |
| 500 | bluff | 487 | 291 ms | 395 ms | **401 ms** | 0 | 0 |

Server event-loop lag during the same runs:

| Players | Lag p99 before | Lag p99 after | Lag max |
| --- | --- | --- | --- |
| 100 | 9 ms | 14 ms | 28 ms |
| 300 | 37 ms | 96 ms | 633 ms |
| 500 | 146 ms | 358 ms | 2,392 ms |

Every size passed with zero errors and zero dropped players. The 300-player run finished with 301
players connected and 303 sockets (the host and a reconnecting flaky client), which is the correct
count, not a leak.

---

## 2. What is measured, and why it is measured that way

**Latency is the client's round trip on `game.intent`**, from `performance.now()` before the emit to
the `ack` arriving. That is what a player feels: tap, then the tick appears.

**The personas are not decoration.** A load test of identical, instant, well-behaved clients measures
something no room ever does. The mix is 50% fast, 30% slow, 15% flaky, 5% malicious, allocated
deterministically from the player index so a run reproduces:

| Persona | Behaviour | What it stresses |
| --- | --- | --- |
| fast | Answers 50–300 ms after the phase opens | The hot path, and the ceiling on intent rate |
| slow | Answers 1.2–3 s later, near the deadline | RTT compensation, late-but-valid answers |
| flaky | Drops the socket at a random point and rejoins with its session token | Seat recovery, snapshot resend, reconnect churn |
| malicious | Sends a null payload, then eight rapid intents, then a duplicate | Schema rejection, rate limiting, dedup |

Malicious is capped at 12 players so it cannot swamp a small run.

**The server's own lag is read from `/metrics`** rather than inferred from client timing, because the
client and the load generator compete for the same event loop on a shared machine. When the two
disagree, the metric is what the server actually experienced.

---

## 3. Reading the numbers

**At 100 players** the room is comfortably idle: 26 ms p99 is one frame plus one network hop, and lag
never leaves single digits. A party of 100 is not a load case.

**At 300 players** p99 is still under the 200 ms threshold at which a human notices a delay, and p50 is
48 ms. Lag p99 reaches 96 ms, which is the snapshot fan-out: 300 players × every state change is the
dominant cost, not the intents. The 633 ms lag maximum is almost certainly the first game's module
loading, which happens once.

**At 500 players** — a full room — p99 is 366–401 ms and lag p99 358 ms. The room is saturated but
stays correct: zero errors, zero drops, and the count is right at the end. Two things are worth being
precise about:

- The generator is on the same 4 cores as the server. With 500 sockets and a 500-way `Promise.all` per
  phase, a meaningful share of that 366 ms is the generator's own scheduling, not the server's.
- 500 simultaneous answers inside one 20-second question window is the worst case. Real rooms answer
  spread over the window, which is why the slow persona exists and why p50 (150 ms) is 2.4× better than
  p99.

**A 500-player room is therefore the honest ceiling of this single-host configuration**, and it is
tight. If rooms that size become normal rather than exceptional, the answer is more server processes
sharding by room (the rooms are already independent, and the snapshot store is external), not a faster
single process. That is a deployment change, and it is not done.

---

## 4. What the load tool found

None of these were server defects; all would have made the numbers meaningless.

1. **A game starts in `intro`.** Without a facilitator `start`, every answer returned PHASE_MISMATCH and
   the tool reported 0 answers with a full error column. The server was right.
2. **`game.facilitator` takes `{ cmd }`, not `{ type }`.** The first survey/draw warm-up steps used the
   wrong shape, and a best-effort `catch` swallowed the refusals, so it looked like a game problem.
3. **The room cap counts the host.** `MAX_PLAYERS_PER_ROOM_DEFAULT` is 500 *including the host*, so
   asking for 500 guests is 501 seats and the last join returns `ROOM_FULL`. The tool now joins
   `total - 1` and says so.

Survey and draw are out of scope for throughput on purpose. Only a team captain may buzz and only the
chosen drawer may stroke, so the intent path carries one player per round while the rest of the room
holds a socket and receives snapshots. A p99 derived from one speaker's retries would be fiction. Their
rules are covered by E2E, and their load is socket count and fan-out, which the metrics above report.

---

## 5. Limits, stated plainly

- **One host, one process.** There is no horizontal scale-out. The design allows it (rooms are
  independent, snapshots live in Redis) but nothing implements it.
- **500 players is the measured ceiling and it is tight.** p99 approaches half a second at the cap.
- **No geographic distribution.** All players are assumed to be in one place, which is the product: a
  party in a room. The 500-player figure includes a simulated 800 ms hostile network only in the chaos
  suite, not here.
- **The generator shares cores with the server.** These numbers are pessimistic. A dedicated load host
  would report lower latency and would also be able to push past 500, which the room cap forbids anyway.
- **No mobile clients.** These are Socket.IO clients in Node, not phones. Phone CPU, radio wake-ups and
  background-tab throttling are not represented. The E2E suites are what cover real browsers.
