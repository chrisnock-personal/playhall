<img src="brand/mark.svg" width="72" alt="Playhall logo: a pawn walking into an arched hall">

# Playhall

**Game rooms where a host invites people in, some of them play, and everyone
else pulls up a chair and watches.**

- Each room has a **host**, **players** (the game decides how many seats) and
  **watchers**.
- Everyone has a table chat. Watchers also get a gallery chat that players
  can't read during a game.
- Rooms have voice and video (self-hosted LiveKit), and optional transcripts.

**[Project overview](https://github.com/chrisnock-personal/project-overviews/tree/main/playhall)**: the whole tour in pictures.

![A chess room during a game, with the side panels opened out: the players on the left, the board, the players' chat on the right, and three people watching along the bottom](docs/screenshots/chess-room.png)

<p>
<img src="docs/screenshots/lobby.png" width="49%" alt="The lobby: rooms playing several games, and the form for a new room">
<img src="docs/screenshots/letterworks.png" width="49%" alt="Letterworks: INERTIA across the centre, all seven tiles for 54 points, and the next rack">
</p>
<p>
<img src="docs/screenshots/realm-duel.png" width="49%" alt="Realm Duel: the opponent's face-down cards and your three creatures with their stats, the attack styles and Lock in">
<img src="docs/screenshots/manor-mystery.png" width="49%" alt="Manor Mystery: the plan of Blackthorn Hall, your cards and your notebook">
</p>
<img src="docs/screenshots/leaderboard.png" width="62%" alt="Leaderboards: the top three and the table for the week">

## Games

Thirty-two games, drawn from one shared kit of boards, pieces, cards, chips
and dice ([docs/games.md](docs/games.md)). Every game is a plug-in with its own
seats, rules and board; the room around it stays the same.

| Kind | Games |
|---|---|
| Board | Chess, Bounty Board (chess with a bounty shop; prototype art), checkers, Chinese checkers, Four in a Row, Snakes and Ladders, Ludo, Sea Battle, Landgrab (property trading on our own 24-space Port Briar board) |
| Cards | Blackjack, Colour Clash, Texas Hold'em, Hearts, Spades, Thirty-One, Gin Rummy, Bridge, Poophead (the shedding game also known as Palace), Realm Duel (creature card duel with a 30-creature draft), Realm Battle (its team version, drafting from the same pool) |
| Casino and hall | Bingo, Roulette, Craps |
| Words and talking | Letterworks (crossword tiles), Clue Words (5×5 team word game), What Am I? (3-8 players), Fill the Blank (3-8 players) |
| Mystery and guessing | Manor Mystery (country-house murder), Ship2Shore (WW2 hidden roles, 5-11 players), Who Dat? (guess the face, two players) |
| Toy battle | Carpet Command (working name; toy soldiers with fog of war, two players) |
| Real time | Paddle Duel (two paddles, the server runs the ball) |

There is also the **camera table**, for any real board game on your own table.

**Under way:** OpenBOR rooms run on the server, and the engine's picture and
sound can already be streamed into a room, off by default
([docs/openbor.md](docs/openbor.md),
[the engine menu in a room](docs/screenshots/openbor-room.png)).

**Next:** sharing a game running on your own PC with remote players using
controllers, and web-game plug-ins. See [docs/design.md](docs/design.md).

## What works now

### Accounts and guests

- Sign up with a username and password, or join from an invite link with just
  a display name.
- Hosting needs an account.

### Rooms and roles

- Create a room, play in it yourself or just host.
- Free seats are open to anyone, or only to people the host seats; watchers
  ask for a seat and wait in a queue.
- After each game: same players, winner stays, or both rotate out; the players
  can start a rematch when they all agree (in rooms where anyone can sit).

### Private rooms

- A host can give a room a password; everyone else needs it to get in (the
  host and seated players don't).
- Changing it makes everyone else enter the new one.

### Host rules

- Seat policy, guests playing, the after-game rule, time control, chat
  permissions, watcher cameras, listing in the lobby, closing the room.

### Games

- Each game has its rules in a How to play tab.
- Finished games can be replayed move by move; hidden cards stay hidden.

### Chess

- Moves are checked on the server; clocks with increments, draw offers,
  resigning, promotion, checkmate, stalemate, repetition and the 50-move rule.
- The board is lichess's chessground.

### Computer players

- Available in every game except the camera table.
- The host can put a bot in any free seat between games, so a small group can
  fill a bigger table; chess, Letterworks, Manor Mystery, Four in a Row,
  checkers and the strategic card and board games also offer gentle, fair and
  strong levels.
- A bot plays from its own seat's view, exactly what a person there would see.
- Games with a bot don't count for the leaderboards.

### AI players (optional)

- So far in Ship2Shore, Hold'em, Manor Mystery, Fill the Blank, Clue Words and
  What Am I?.
- A language model on a server the admin runs (an Ollama address, set on the
  Admin page) plays a seat: in Ship2Shore it makes the social moves (who to
  trust, votes, who goes to the sharks) and talks at the table; in Hold'em it
  makes every betting decision with table talk; in Manor Mystery it chooses
  suggestions, cards to show and accusations, with its table lines written
  from the move it actually made.
- The computer player's rules make the arithmetic moves and step in whenever
  the model is slow or wrong.
- Nothing is sent anywhere but that server.

### The camera table (needs LiveKit)

- Any real board game: the host types its name, picks 2 to 8 seats and films
  the board with a phone on a stand (scan the code from the room's Table
  camera button; the phone needs no account and takes no seat).
- The board fills the stage for everyone; the room keeps whose turn it is, a
  dice roller rolled on the server (d4 to d20, every roll said in the chat), a
  score pad and the move timer.
- At the end the host enters the places and every player confirms them before
  it counts; a dispute means it doesn't.
- Leaderboards have a tab per game name.

### Chat

- Table (everyone reads it; watchers write only between games unless the host
  allows it) and Gallery (watchers only; hidden from players while a game is
  on).

### Voice and video (needs LiveKit)

- Uses the `media` compose profile.
- Join the table or the gallery, split like the chat; you join muted with your
  camera off.
- Push to talk, a talking ring, a volume per person.
- Players' cameras show on their seat cards; watchers' cameras show in the
  gallery strip only when the host allows it.
- With a watcher delay, watchers get neither the players' voice nor their
  video during play.
- In Realm Battle team games, players can also join their side's private voice
  channel; it's audio only, and the next game gives the side a new one.
- Works in Chrome, Firefox and Safari, on desktop and phone; if joining
  stalls, you get an error you can retry after 20 seconds rather than
  "Joining…" for ever.

### Transcripts (optional)

- Needs `WHISPER_URL`.
- When the host turns them on, what people say in voice appears in the chat as
  "said" lines, with a clear notice for everyone in voice.
- Only the text is kept, never the audio.
- The admin can switch them off for the whole server.

### Room layout

- The top bar, players, watchers and side panel each expand, shrink or hide;
  Default, Focus and Social layouts; your layout is remembered per game.
- During a game the players panel shrinks to avatars (the game shows the
  players), and on windows narrower than 1600 px the chat shows as a rail with
  unread counts until you open it.
- Works on a phone.

### Animations and table sounds

- Dice tumble, cards are dealt and fly to the pile, chips slide to the pot,
  pieces walk, hop and climb, Sea Battle shots land with a splash; each with a
  short sound made in the browser (no audio files), quieter under voice chat,
  off for watchers unless they turn it on.
- A speaker button in the room mutes them or sets the volume.

### Your settings

- Microphone, speakers and camera (pick one when you have several, with a
  level meter, a test sound and a preview), your password and the theme.
- Changing your password signs you out on your other devices.

### Points, leaderboards and stats

- 3 points for a win, 1 for a draw, 0 for a loss.
- Leaderboards for this week, this month and all time (ranked from 5 games);
  each player's record, results as White and Black, points per week, how games
  ended, recent games and head-to-head records.
- When a game ends, the room shows the points, new totals, ranks and the
  head-to-head.
- Only games between account holders in rooms set to count are counted.

## Run it

### Linux

```bash
cp .env.example .env    # fill in POSTGRES_PASSWORD and JWT_SECRET
podman build -t localhost/playhall:latest .
podman-compose up -d --force-recreate
```

Then open https://localhost:8450 (an old `http://` link redirects there).

### HTTPS certificate

Playhall serves HTTPS by default, because browsers only allow microphones and
cameras over HTTPS.

- On first start it makes a self-signed certificate, kept in the
  `playhall-certs` volume so redeploys don't change it.
- Each device accepts it once (the browser's warning, then "proceed").
- To use a real certificate, either upload it on the platform settings page
  (below), or put `server.crt` (the certificate and any intermediates, PEM) and
  `server.key` in that volume and send the app `SIGHUP`
  (`podman-compose kill -s HUP app`).
- Either way it checks the pair and swaps it in with no restart.

### Windows and macOS

Install Docker Desktop (or Podman Desktop with its Compose support), start it,
and run these from a terminal in this folder:

```sh
cp .env.example .env    # Windows PowerShell: copy .env.example .env
# fill in POSTGRES_PASSWORD and JWT_SECRET (at least 32 random characters)
docker compose build
docker compose up -d --force-recreate
```

With Podman Desktop, use `podman compose` (or `podman-compose`) in place of
`docker compose`. - As on Linux, open https://localhost:8450 and accept the self-signed
  certificate once.
- From another device, use the machine's LAN address and put it in `TLS_HOSTS`
  before the first run.
- To swap in a real certificate later, use `docker compose kill -s HUP app` (or
  the Podman equivalent).

### Voice and video (optional)

1. Set the LiveKit values in `.env`, including `LIVEKIT_NODE_IP` (the address
   browsers reach this machine on).
2. Start with `docker compose --profile media up -d --force-recreate`.
3. Open TCP 7881 and UDP 7882 if the machine's firewall blocks them.

Use the machine's network address even when testing on the machine itself: with
`127.0.0.1`, Chrome and Safari connect but Firefox can't.

### First admin

- A fresh install makes the account **admin** with the password in
  `ADMIN_PASSWORD`, or, if that isn't set, a random one printed once in the
  server's log (`podman-compose logs app`). It must choose its own password at
  its first sign-in before anything else opens.
- Or create an account, then set `ADMIN_USERNAMES` to its username and restart.
  Only accounts that exist when the server starts become admins this way, so
  nobody can claim a listed name by registering it first; the server's log says
  which listed names don't exist yet.

### Platform settings

Admins get a "Platform" link in the top bar (`#/admin`):

- sign-ups and guests on or off
- voice and video on or off
- the defaults for new rooms
- the HTTPS certificate
- making other accounts admins
- closing any room

These are kept in the database and apply to everyone. Each person's own settings
(devices, theme) stay on the Settings page.

### Staying signed in

- "Keep me logged in on this device" on the sign-in page keeps an account signed
  in after the browser closes, for 90 days since the last visit.
- Without it the sign-in ends when the browser closes, or after a day. (A
  browser set to reopen its last tabs may count as never closed.)
- Signing out or changing the password ends it either way.
- Guests stay for 7 days.

### One server instance only

Do not run multiple app instances: a password change on one would not revoke
tokens checked on another. Session token versions (`tokenVersions`) are cached
in memory and assume one server instance, like the suspended-account cache.

### Demo data

To try it with data (eight players, six rooms and two months of games; prints
the demo players' password):

```bash
podman-compose exec app node dist/server/demo.js            # load
podman-compose exec app node dist/server/demo.js --remove   # remove
```

Build with `podman build` before `podman-compose up`: `up --build` on its own
has left the old container running.

### Settings in `.env`

| Setting | Meaning |
|---|---|
| `POSTGRES_PASSWORD` | Database password (`python3 -c "import secrets;print(secrets.token_hex(24))"`) |
| `JWT_SECRET` | Signs sessions; at least 32 random characters or the server won't start |
| `ALLOW_SIGNUP` | `false` stops new accounts (guests still work). Only the starting value: once an admin changes it on the platform settings page, that wins |
| `ADMIN_PASSWORD` | The default admin's first password (default: a random one, printed once in the log); it has to be changed at the first sign-in anyway |
| `ADMIN_USERNAMES` | Usernames that are always admins, comma-separated (e.g. `chris`): register the account first, then restart. Admins can make other accounts admins on the platform settings page |
| `PLAYHALL_PORT` | Port on the host (default 8450) |
| `TLS` | `on` (default): HTTPS; `off`: plain HTTP, e.g. behind your own proxy that does HTTPS |
| `TLS_HOSTS` | Extra names or addresses for the self-signed certificate, comma-separated (e.g. `playhall.home,192.168.1.50`); localhost is always in it |
| `WHISPER_URL` | A whisper.cpp server (`POST /inference`) for transcripts, e.g. `http://host.containers.internal:8090`; empty = no transcripts. Playhall never starts its own |
| `TRANSCRIPTS` | `off` switches transcripts off on this server even with `WHISPER_URL` set. When on, each room's host decides (off by default); only the text is kept, never the audio |

## Develop

### Commands

```bash
npm install
npm test                 # game rules and room engine
npm run typecheck
DATABASE_URL=postgres://... JWT_SECRET=... TLS=off npm run dev:server   # :8450
npm run dev:client       # Vite on :5173, proxying /api and /ws
node scripts/smoke.mjs http://localhost:8450   # end-to-end check against a running server
# (start the server with ADMIN_USERNAMES=smoke_admin and it tests the platform settings too)
node tests/browser.mjs http://localhost:8450   # the same in a real browser (Playwright)
node tests/browser.mjs http://localhost:8450 firefox   # or webkit (npx playwright install firefox webkit)
node tests/wordboxes.mjs http://localhost:8450   # the "your own words" boxes send on leaving them
node tests/paddle-duel.mjs http://localhost:8450   # Paddle Duel (stored as pong) named on the lobby, room and leaderboard screens
node tests/turn-notify.mjs http://localhost:8450   # the "notify me when it is my turn" setting, at phone and desktop widths
NODE_TLS_REJECT_UNAUTHORIZED=0 node tests/voice.mjs https://localhost:8450   # voice, fake mics (needs LiveKit)
NODE_TLS_REJECT_UNAUTHORIZED=0 node tests/video.mjs https://localhost:8450   # video, fake cameras (needs LiveKit)
NODE_TLS_REJECT_UNAUTHORIZED=0 node tests/cameratable.mjs https://localhost:8450   # the camera table: a phone as table camera, dice, results (needs LiveKit)
# voice, video and the camera table also run in Safari's engine: add webkit after the address
NODE_TLS_REJECT_UNAUTHORIZED=0 node tests/transcripts.mjs https://localhost:8450   # speech to said lines (needs LiveKit and WHISPER_URL)
npm run demo             # demo data into DATABASE_URL (--remove to take it out)
```

### Test sound

Every test and screenshot browser starts through `launchMuted()` in
`tests/mute.mjs`, so a test run plays nothing on your speakers: Chromium and
Firefox are muted, and a unit test fails if any other file imports Playwright
or starts a browser. WebKit has no mute switch, so outside GitHub Actions
(`CI` and `GITHUB_ACTIONS=true`) it refuses to start unless `WEBKIT_NULL_SINK`
names a null sink to play into. Whether WebKit always honours that sink has not
been checked, so turn your speakers down the first time. Remove the sink after:

```sh
module=$(pactl load-module module-null-sink sink_name=playhall_test)
WEBKIT_NULL_SINK=playhall_test node tests/browser.mjs http://localhost:8450 webkit
pactl unload-module "$module"
```

### CI and releases

CI (`.github/workflows/ci.yml`) runs the typecheck, unit tests, build, the
end-to-end and browser tests against a real Postgres, loads and removes the
demo data, audits runtime dependencies and scans for secrets; a second job
builds the image, runs it with compose and LiveKit, and runs the voice, video
and camera-table tests in Chromium, Firefox and WebKit (Safari's engine). A `v*` tag publishes a multi-arch
image to `ghcr.io/chrisnock-personal/playhall` once CI has passed on that
commit.

## Layout

```
src/shared/game.ts         the contract every built-in game implements
src/shared/games/chess.ts  chess (chess.js), with clocks and draw offers
src/shared/protocol.ts     room settings, snapshots and WebSocket messages
src/server/rooms/room.ts   one room: roles, seats, queue, chat, game lifecycle
src/server/rooms/manager.ts loading, saving and unloading rooms
src/server/ws.ts           /ws: one snapshot per person after each change
src/server/stats.ts        results, leaderboards, a player's stats
src/server/platform.ts     platform settings (the admin's), cached from the database
src/server/admin.ts        /api/admin: settings, certificate, admins, closing rooms
src/server/demo.ts         demo data (load / --remove)
src/client/room/           the room layout and its collapsible panels
src/client/games/          each game's stage, side-panel tab and settings
migrations/                numbered SQL, applied at start-up
brand/                     the logo (a pawn walking into the hall) and icons
```

## Licence

GPL-3.0-only. See [LICENSE](LICENSE).
