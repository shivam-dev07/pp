# Pocket Arcade

This branch adds a new category after the existing 11 cards. The previous stage and table games keep their IDs. The host opens the existing game picker and expands Pocket Arcade. Invite at least two guests before starting. The host sees the shared board and can end the game. Each player locks one move per round. After six rounds the host closes the results to return to the lobby.

## Games

- **Switchback** (Racing) — Plan three lane changes. Dodge the orange blocks and collect every star.
- **Penalty Parade** (Sport) — Pick a corner to shoot, then a corner to defend against the player before you.
- **Beacon Bay** (Memory) — Watch the buoy lights. Repeat their sequence once the lights go dark.
- **Castle Shift** (Co-op) — Defend three gates. Assign yourself where the team needs help. Cover every target.
- **Orbit Market** (Strategy) — Bid for the satellite using your budget of 20 across all six lots. All bids are spent. Top bids split the prize.
- **Reef Raiders** (Strategy) — Dive for a pearl bed. Split its bounty with everyone who picks the same bed.
- **Vector Vault** (Puzzle) — Guide the rover from the white dot to the diamond in three steps. Stay on the board.
- **Sky Freight** (Co-op) — Pick a ballast weight. Get the crew’s total as close as possible to the airship target.
- **Prism Clash** (Battle) — Choose an element against the next pilot. Water beats fire, fire beats leaf, leaf beats water.
- **Meteor Patrol** (Co-op) — Cover as many incoming meteors as possible. Aim at two different targets. Duplicate hits are wasted.
- **Pocket Circuit** (Logic) — Flip switches to reach the target sum. Tap again to switch one off.
- **Summit Club** (Survival) — Choose a trail or camp. Each trail has a visible avalanche risk. Camp guarantees 30 points.

## Review and deployment

- Open `/arcade.html` to practice against five bots on one device. This also works as a standalone HTML file.
- Deploy API and web together for separate phones. Use the existing room session, same-origin frames and one server process. No new credentials, database migrations or dependencies are required.
- Run `node scripts/check-arcade.mjs`, `node scripts/test-featured.mjs`, `node scripts/check-nightshift-rules.mjs` and the existing repository verification commands. Check `apps/server/dist/arcade.mjs` after building.
- Check host, guest, refresh and end-game flows on real devices. Each guest polls the existing endpoint. Test load on the actual VPS before hosting an event. Simulated guest counts do not certify network capacity.
- A guest arriving after launch waits for the next game. Timers advance when a phone or host polls. Live results stay in memory. Hidden choices are held on the server. The memory puzzle sends the sequence during the viewing window. This is casual play with no anti-cheat guarantee.
- Keep the embedded practice copy of the engine in arcade.html synchronized with apps/server/src/arcade.mjs. The static covers use the same drawing functions as the game screens.
