# Party Tables

## Nightshift preview

Start at `/nightshift.html` for the redesigned five. Choose solo with bots or pass the device between turns. The quiz rotates first access on a shared device. On separate phones the first buzz accepted by the server gets 12 seconds. Use Host on a game card. The matching title is highlighted in the lobby picker after the room opens. A shared screen shows table scores while guests play on their own phones. No new database or account setup is required.

- Quick Bell uses five questions from a bank of 15. Other players can buzz after a miss or timeout.
- Punchline Club has three anonymous writing and voting rounds. The preview bots use scripted lines.
- Blackjack uses points, a dealer standing on soft 17, hit and stand. There is no betting, split or double.
- Four in a Row has column controls and a highlighted winning line.
- Crazy Eights deals seven cards each for two players and five otherwise. Draw one and pass when stuck. Eights choose suit.

Run `node scripts/test-featured.mjs` and the checks below. The web build must serve the three nightshift files at the origin root and permit same-origin frames. The phone component passes a private view into the frame and validates message origin and frame source. Test with two separate phones for the card games and at least three for Punchline Club. Deploy the API and web together. Keep the preview rules in nightshift.js synchronized with the server module.

The checks exercise the rules and simulated UI. Verify a real browser, the TypeScript build, formatting, network latency, and actual concurrent load before an event. The single-device preview has no remote players.

## What changed

The original six stage games remain available. The homepage shows the six original cards followed by Quick Bell, Punchline Club, Blackjack, Four in a Row and Crazy Eights in one grid. Try it launches that game against bots. The full host picker retains the other 24 table games. These are original variants with simplified rules. The earlier Crowd Night installer is independent and is not required.

- Open `/party-tables.html` for solo play with bots or pass-and-play on one device. The demo is self-contained and resets on refresh. Word and sketch bots use sample responses.
- Use `/host` to create a fresh lobby. Invite phones through the usual QR code or `/play`. Wait until everyone joins, then open the game picker and choose a title. Each connected guest is assigned to a table. The host sees scores and can end all tables. Close tables before starting a stage game.
- Four in a Row, Fleet Hunt and Island Duel use pairs. An odd guest gets a bot. Other titles split guests across balanced tables. Quick Bell runs independently per table.
- The multiplayer server uses the existing session token and room membership. It handles actions and private views through `POST /api/rooms/:code/tables`. Each client polls about once every 1.4 seconds. Table data lives in the server process. No new database migration, Redis service or dependency is required for this feature.

## Games and rules

| Game | Short round |
| --- | --- |
| Quick Bell | Buzz first, then choose an answer. A miss opens the question to rivals. Five questions, 100 points each. |
| Punchline Club | Write a line, then vote anonymously for a rival. Each vote earns 100 points. Three rounds. |
| Blackjack | Get closer to 21 than the dealer. Aces count as 1 or 11. Dealer stands on 17. Win 2, tie 1, natural win 3. |
| Four in a Row | Take turns dropping discs. Link four horizontally, vertically or diagonally. |
| Crazy Eights | Match the suit or rank. An eight lets you name the next suit. Draw one and pass if stuck. Empty your hand first. |
| Mind Link | The leader picks secretly. Predict their pick. |
| Fuse Deck | Draw a card or spend your one pass. Avoid the fuse. |
| Bank or Break | Roll to grow your pot. Bank to keep it. A one loses the pot. |
| Fleet Hunt | Three hidden ships per side. Hit all three first. |
| Hue Hunt | Describe the secret colour in words. Others pick the matching swatch. |
| Code Pair | Give one clue connecting two secret words. Others guess one. |
| Sketch Chain | Alternate drawing and describing what the last person sent. |
| Face Finder | Ask about one feature per turn or guess the secret face. |
| Five Card Draw | Replace one card or keep all five. Best poker hand wins. |
| Same Wave | Type a word. Earn one point for every matching teammate. |
| City Loop | Roll and buy streets. Land on a rival’s street to pay rent. |
| Tile Sprint | Draw a tile and discard one. Collect three equal or consecutive tiles. |
| Block Trade | Draw a deed or trade with the market. Collect three of one district. |
| Odd Brief | One spy gets no topic. Give clues, then vote out the spy. |
| Island Works | Gather resources and build settlements. Highest score wins. |
| Rail Link | Connect towns in order using matching train tickets. |
| Case File | Investigate clues or solve the case. Wrong guesses cost a turn. |
| Castle Trail | Extend the shared trail. Score for completed castles. |
| Bluff Stack | Play a hidden card claiming the required rank. Challenge a bluff or accept. |
| Gem Studio | Take gems or buy workshops for points and permanent discounts. |
| Containment | Work together. Treat outbreaks before a city reaches six. |
| Block Raid | Draw or steal a random deed. Collect three of one district. |
| Harbour Cards | Pick a resource card and trade pairs for harbour points. |
| Island Duel | Two rivals race to build forts or charge a toll. |

## Files

- `apps/server/src/party-tables.js` contains seating, game logic, scoring, private views and role checks. The server TypeScript configs enable JS compilation. The JS rules are outside static type checking.
- `apps/server/src/app.ts` registers the authenticated endpoint and checks for active tables before a stage game starts.
- `apps/web/src/components/tables.tsx` renders host controls, phone choices, scores and sketch input. The home, host and play routes expose these features.
- `apps/web/public/party-tables.html` includes a standalone snapshot of the rules plus its own UI and bots. Keep this copy in sync when changing rules.
- `scripts/check-party-tables.mjs` exercises simulated tables, stale actions, host permissions and the poker hand projection.

## VPS preview handoff

Use the current main branch in a clean checkout. Preserve existing VPS secrets, volumes and local changes. The code is already applied. Skip the earlier installers. Follow [RUNBOOK.md](RUNBOOK.md) for the existing services and environment variables.

For the quickest preview, serve just the standalone HTML file from the public web root. For multiplayer, build and deploy both web and server from the same revision. Use Node 22 and the pnpm version pinned in package.json.

```bash
pnpm install --frozen-lockfile
node scripts/check-party-tables.mjs
pnpm build
pnpm typecheck
pnpm test
pnpm lint
pnpm check:tokens
pnpm format:check
```

Keep one server process for this preview. Route /api and /socket.io to the server, including WebSocket upgrades. Set PUBLIC_WEB_URL and CORS_ORIGINS for the preview origin. Check /healthz and /readyz, then open the demo and try a live room with two phones. Check that a guest cannot start or end tables, each poker hand stays private, a reconnect restores the seat, and ending tables allows a stage game to start. Return the public preview URL and any failing checks to the owner.

## Verification and limits

Isolated simulations exercised all 29 modes and both demo control paths. These checks used an in-memory JavaScript harness with simulated UI elements. Real browser, full build, CI and live network results must be checked separately.

The default capacity includes the host, leaving up to 499 guests. This is a seating limit, not a tested throughput guarantee. At capacity, polling alone may generate roughly 360 requests per second. Benchmark the table endpoint separately before a large event. Late arrivals wait for the next game. A disconnected seat may stall play until the player returns or the host ends tables. Restarting clears tables. Scores are per table and are not written to the admin results archive. Use trusted test groups for free-text games.
