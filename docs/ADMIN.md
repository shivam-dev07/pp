# How the admin works

This is written for the person who runs events, not for whoever maintains the server. It explains what
the admin is for, who should have an account, and what each screen does on the day.

The admin lives at **`/admin`** and is completely separate from the host screen. A facilitator running a
party never needs it; an organiser setting up next month's events lives in it.

---

## The short version

The party platform has two front doors, and they are for two different jobs:

| | **Host** (`/host`) | **Admin** (`/admin`) |
|---|---|---|
| Who | Whoever is in the room, holding the laptop | Whoever plans the events |
| When | During the party | The week before |
| Sign-in | Fixed host username and password | A real account, per person |
| Used for | Creating a room, starting games, watching the leaderboard | Setting up events, uploading question packs, pulling results afterward |
| How long | Minutes | Recurring |

If you are standing in front of a projector with a room full of people, you want **Host**. If you are
sitting at your desk wondering what questions will be asked on Friday, you want **Admin**.

---

## Signing in

The admin has proper accounts: an email address and a password, one per person. There is no shared
login, so the activity log can tell you who changed what.

Three things follow from that, and they matter in practice:

- **Accounts are personal.** If two people both need admin access, give them two accounts. A shared
  login makes the audit trail useless — every change reads as "admin" and nobody knows who made it.
- **Sessions expire.** After a period of inactivity you sign in again. This is normal and is what stops
  a shared laptop from staying logged in over a weekend.
- **Removing someone's access is one action.** Deactivate their account; nothing needs rotating, because
  nothing was shared.

The host sign-in is deliberately *not* like this. It is a single fixed credential per deployment,
because a facilitator must be able to start a party when the venue wifi is struggling and a login
round-trip is unreliable. That trade-off is the right one for the host screen and the wrong one for the
admin, which is why they are separate.

---

## What each screen does

### Events

The list of everything scheduled, past and upcoming.

An **event** is one party: a name, a date, a venue, and the games you plan to run. Creating one gives
you a container to attach question packs and branding to, so the next person to run that event does not
have to rediscover your choices.

On the day, the host does **not** need the admin. The host creates a room and plays. The event record is
for planning and for finding the results afterward.

### Event setup (the wizard)

A guided form for building an event. It walks through naming it, choosing which games are on, attaching
content, and setting the branding. You can save partway through and come back — a half-finished event is
not usable by anyone else until it is published, so there is no risk in saving a draft.

### Question packs

This is where the content lives: the quiz questions, the bluff prompts, the survey boards, and the
drawing words.

A **pack** is a reusable set of questions for one game. Upload one as a spreadsheet, preview what the
platform understood from it, then save. Packs are reusable across events, so a good general-knowledge
deck is written once and used every quarter.

Two things worth knowing:

- **Always preview before saving.** The importer tells you exactly how many questions it read and flags
  rows it could not understand. A malformed spreadsheet usually shows up as "read 8 of 10 questions",
  and that is your chance to fix it rather than discovering it mid-party.
- **A pack is versioned when you save it.** Editing a pack does not silently change an event that has
  already used it.

### Results

Every finished game is recorded: who played, what they scored, and when it finished. This is the screen
to open the morning after, when someone asks who won.

Results are written as each game ends, so if the session is interrupted you still have everything up to
that point.

### Branding

Colours, logo and event name, applied to the player's phone screen for that event.

Keep it simple: the player sees this on a small screen for about two seconds while joining. A logo and
one accent colour is enough. If you make the surface too busy, the room code gets harder to read, which
is the one thing on that screen that has to be legible.

---

## Who should have an account

Keep the list short. An admin account can change what the whole company will see on Friday, so treat it
like access to the event calendar rather than to a tool:

- **Event organisers** — yes, they are the main users.
- **A second organiser as cover** — yes, so an event is not blocked by one person being on holiday.
- **Facilitators who only run the room** — no. They use the host screen, which needs no account.
- **Everybody** — no. There is nothing in the admin a player needs.

---

## A realistic week

1. **Monday** — create the event, pick the games, set the branding.
2. **Tuesday** — upload the question packs and preview the import. Fix any rows the importer flagged.
3. **Thursday** — if Guess the Colleague is on the list, send the submission link around and approve the
   facts you want to use. (This is the step people forget, and it is the one that stops a game from
   starting.)
4. **Friday, 5pm** — the facilitator opens `/host`, signs in with the host credential, creates a room,
   and plays. They never open the admin.
5. **Monday after** — open Results and answer all the "who won" questions at once.

---

## When something goes wrong

**"The host says it cannot create a room."**
That is the host screen, not the admin. Check the host credential with whoever set up the deployment.

**"Guess the Colleague will not start."**
Not an admin fault, but the fix is here: it needs approved fun facts. Create a submission link from the
host screen, collect them, and approve them. The host screen now says this in those words instead of a
generic error.

**"A pack imported with the wrong number of questions."**
Re-upload it. The preview step on the next import will show the count; do not save until it matches what
the spreadsheet actually contains.

**"I need to see what happened in an event from three months ago."**
Results keeps finished sessions. Look the event up by date.

---

## What the admin deliberately does not do

Worth stating, because it is a common question:

- **It does not run games.** Only the host screen does that. The admin prepares content; the host plays
  it.
- **It does not create rooms.** Rooms are short-lived and created by whoever is hosting, at the moment
  they need one.
- **It has no access to a live party.** Changing a pack mid-event does not change the game already
  running — that is what keeps a live round from suddenly getting different questions.

---

## The one thing to get right

The host/admin split is the whole design in one sentence: **the admin decides what will happen, and the
host decides what is happening now.**

If you find yourself opening the admin during a party, you are in the wrong place. If you find yourself
opening the host screen a week beforehand, you probably want the admin instead.
