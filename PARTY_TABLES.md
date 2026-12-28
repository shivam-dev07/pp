# Party Platform game additions

The original six games and their card copy remain first. Five more cards follow in the same grid. Only the new cards have Try links. The host can start them from the existing game picker after guests join.

| Game | Players per table | How it works |
| --- | --- | --- |
| Quick Bell | 2–16 | Buzz first for a 12-second answer window. |
| Punchline Club | 3–12 | Write a line, vote anonymously and reveal the authors. |
| Blackjack | 1–5 | Hit or stand against the dealer for points. |
| Four in a Row | 2 | Drop discs to connect four. An odd guest gets a bot. |
| Crazy Eights | 2–8 | Match suit or rank. Eights change the suit. |

## Preview and deployment

The root files `party.html` and `nightshift.html` are standalone catalogue previews. They include the five one-device demos. The original hosted games, admin and sign-in require the application server.

Run `node scripts/check-party-tables.mjs` from the repository root to check both previews and the five server game modes. Run the build and verification steps in [RUNBOOK.md](RUNBOOK.md) before deployment. Deploy web and server together. Preserve the existing environment and data. The web server must serve the Nightshift assets at the origin root and permit same-origin frames.

`node scripts/check-nightshift-rules.mjs` covers the rules that a random playthrough rarely hits (natural blackjack and dealer stand, the wildcard eight, a forced draw, the blocked-end rule, and four-in-a-row wins in every direction). With the stack running, `node scripts/e2e-nightshift-games.mjs` drives all five games in one room through Chromium: QR join URL, three phones, the live iframe view, a result in each game, End tables, and a stage game starting again afterwards.

In a fresh lobby invite guests before starting tables. End tables before returning to the original games. Tables use the existing session tokens and an authenticated polling endpoint. Keep one server process. Table scores are temporary, late arrivals wait until the next round and a disconnected player can stall a turn. Test actual venue load before a large event.
