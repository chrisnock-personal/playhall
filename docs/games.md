# Games

## Phase 1

The list for phase 1 (2026-11-15): chess, checkers, poker, blackjack,
four in a row, snakes and ladders, an Uno-style card game, Ludo and a
Battleship-style game. All of them should feel like one set: shared boards,
pieces, cards, dice and chips where the games overlap.

### Names

Some of these are trademarks of the games' publishers (Uno: Mattel; Connect 4
and Battleship: Hasbro). Playhall uses the generic game, its own name and its
own artwork:

| Asked for | In Playhall | Players |
|---|---|---|
| Chess | Chess (done) | 2 |
| Checkers | Checkers (English draughts, 8×8) | 2 |
| Connect 4 | Four in a Row | 2 |
| Battleship | Sea Battle | 2 |
| Snakes and Ladders | Snakes and Ladders | 2-4 |
| Ludo | Ludo | 2-4 |
| Uno | Colour Clash (a shedding game: match colour or number; our own deck) | 2-4 |
| Poker | Texas Hold'em, play chips only | 2-8 |
| Blackjack | Blackjack against the house, play chips only | 1-7 |

Poker and blackjack use play chips only: no real money, nothing to buy, no
cashing out.

### What the game contract needs (src/shared/game.ts)

Chess got by with two fixed seats, public state and no luck. The new games
need five things, all added once for every game:

1. **Variable seats**: `minPlayers` and `maxPlayers`; the seats list goes up to
   the maximum and the host can start once the minimum are seated. The room
   engine, the seats panel and the lobby's "Players 2 / 4" already work per
   seat.
2. **Hidden information**: `view(state, viewer, now)` where `viewer` is a seat
   or null for watchers. Hands, fleets and hole cards are only in their
   owner's view. Watchers see the public view by default; a room rule can show
   them everything (like poker on television), which is safe because the
   gallery is already hidden from players during play, plus the watcher delay
   from the design.
3. **Luck on the server**: the room engine passes a random source into
   `create` and `act`; shuffles and dice happen on the server, never in the
   browser. A seeded source makes the rules testable and a finished game
   replayable: games with dice or shuffles draw every number through
   `randInt` and wrap their module in `withHistory` (`games/history.ts`),
   which keeps the accepted actions and the numbers that came up in
   `state.history` and replays them to rebuild what a watcher saw. Sea
   Battle's replay is rebuilt from the shots alone.
4. **Actions out of turn**: Sea Battle's placement is simultaneous and a
   poker hand has folds and timeouts. `act` already takes any seat; games
   decide who may act when.
5. **Results for more than two**: a result becomes a ranking of seats
   (`placings`) rather than one winner. Points (2026-11-15):

   | Result | Points |
   |---|---|
   | Sole winner | 3 |
   | Second place, in games of three or more (shared second: 1 each) | 1 |
   | Shared first place (a draw) | 1 each; nobody gets second-place points |
   | Everyone else | 0 |

   Two-player games stay win 3, draw 1, loss 0 (the loser isn't "second").
   In the W/D/L columns a sole first is a win, a shared first a draw, and
   anything else (second place included) a loss. Head-to-head records stay
   two-player only.

Room-level additions that every game gets for free: an optional **move timer**
(so nobody can stall a game of Ludo forever), a "your turn" banner, the
player's colour on their seat card, and the end-of-game card.

**Scoring the house games.** Blackjack has no opponent at the table, so a
"game" is a session of a fixed number of hands (10 by default) from the same
starting chips; the most chips at the end wins (3 points), equal chips share
(1 each). Hold'em is a sit-and-go: everyone starts with the same chips, the
blinds rise, the last player with chips wins. A solo blackjack session doesn't
count for the leaderboard.

### One look for every game (the shared kit)

Everything below lives in `src/client/kit/` and is used by every game that
needs it, so the games read as one family:

| Piece of the kit | Used by | Notes |
|---|---|---|
| **Square board** | Chess, Checkers, Sea Battle (two 10×10 grids), Four in a Row (as a frame) | Chess's colours: light `#E6D5B3`, dark `#A97F57`, last-move amber, the same coordinates |
| **Track board** | Ludo, Snakes and Ladders | The same wood palette and border; our own drawn snakes and ladders |
| **Player colours** | Every game with more than two sides | Colours that differ in lightness as well as hue (amber, teal, violet, rose; lime and blue for seats 5-6; red and slate for the camera table's seats 7-8), so they work for colour-blind players; plus white and black for chess and checkers. Coral was considered for seat 7 but sits between amber and rose; red is darker and more saturated than rose, slate is the one colour with little hue |
| **Discs** | Checkers men and kings, Four in a Row counters, Ludo tokens | One flat disc with a rim, in the player colours; a crown for a king |
| **Pawn token** | Snakes and Ladders | The pawn from the Playhall logo, in the player colours |
| **Die** | Snakes and Ladders, Ludo | One die, rolled on the server, one short roll animation |
| **Cards** | Hold'em, Blackjack (standard 52), Colour Clash (our own 108-card deck in the same frame) | One card face design and one back with the Playhall mark |
| **Chips** | Hold'em, Blackjack | One chip set; amounts always shown as numbers too |
| **Turn and result UI** | All | The room's banner, clocks and result card, not each game's own |

Chess keeps chessground's pieces (cburnett), which people know; the discs and
the logo's pawn are drawn to sit beside them.

### The games

| Game | What's new for the platform | Rules from | Reuse |
|---|---|---|---|
| Four in a Row | First game on the kit; gravity drops | Own (tiny) | MIT Python game for bot levels later |
| Checkers | Square board and discs; forced captures, multi-jumps, kings | Own | |
| Snakes and Ladders | Dice; 2-4 players; placings | Own | yashksaini/snakes-and-ladders-game has no licence: ideas only |
| Ludo | Track board, tokens, captures, safe squares | Own | ShashankGupta10/ludo (MIT, TypeScript): board layout constants |
| Sea Battle | Hidden fleets; simultaneous placement | Own | |
| Blackjack | Cards, chips, the house, sessions of hands | Own | carlssonk/Blackjack-Game-Multiplayer has no licence: ideas only |
| Colour Clash | Our own deck; draw pile; reverse/skip/draw cards; 2-8 players | Own | eperezcosano/Uno (MIT, two players): flow |
| Texas Hold'em | Betting rounds, side pots, hand ranking, sit-and-go blinds | Own engine; a hand evaluator library (MIT) | opencardroom/openpoker (MIT, Ruby): reference |

### Order

1. **Done**: the contract changes (seats, views, randomness, placings),
   with chess moved onto them unchanged, and the **move timer** (Room rules:
   15 s to 5 min a move; run out and you lose a two-player game).
2. **Done**: **Four in a Row** and **Checkers** on the kit's discs, colours,
   square board and player strip (`src/client/kit/`).
3. **Done**: dice and the track boards: **Snakes and Ladders** and **Ludo**
   (2-4 players, places for everyone, the move timer rolls or moves for you).
4. **Done**: hidden information: **Sea Battle** (secret simultaneous
   placement, fleets revealed at the end).
5. Cards and chips: **Blackjack done** (1-7 players against the house, play
   chips, sessions of 5/10/20 hands; one-player sessions are practice and
   don't count); **Colour Clash done** (2-4 players, our own 108-card deck in
   the player colours, hidden hands); **Texas Hold'em done** (2-8 player
   sit-and-go, side pots, rising blinds, our own hand evaluator; fuzzed for
   chip conservation). **All nine phase 1 games are in.**

Every game ships its own **How to play** (the goal and short sections on
turns, moves and endings), shown in the room's Rules tab and in the lobby.

## Games added since phase 1

More candidates are in [backlog.md](backlog.md). "Has a bot" means a computer
player is available.

### Cards

**Hearts** (4 players)

- Pass three, avoid hearts and the queen of spades, or shoot the moon.
- First to 100 ends it. Has a bot.

**Poophead** (2-5 players)

- The traditional shedding game, also known as Palace and by a ruder name.
- Three down, three up, three in hand. 2 resets, 7 means lower, 10 and four of
  a kind burn.
- The last player left holding cards is the Poophead. Has a bot.

**Spades** (#39, 4 players in two pairs, partners across)

- Bid tricks or nil. Spades are trumps and can't be led until broken.
- 10 a trick bid plus 1 a bag; every 10 bags cost 100; a set loses 10 a trick
  bid; nil is ±100. No blind nil.
- First pair to 500 wins as a team. Has a bot.

**Thirty-One** (#42, also called Scat, 2-8 players)

- Three lives, three cards. Take from the deck or discard and throw one away.
- Best total in one suit counts; three of a kind is 30½.
- Knock for last turns: the lowest hand loses a life, ties all lose. 31 costs
  everyone else a life. Has a bot.

**Gin Rummy** (#40, 2 players)

- Runs and sets are arranged for you, and laying off is done for you.
- Knock at 10 or less deadwood; gin and undercut score 25; first to 100.
- No first-upcard ritual and no Oklahoma. Has a bot.

**Bridge** (#37, 4 players in two pairs)

- North-South (Amber and Violet) against East-West (Teal and Rose).
- The auction has doubles and redoubles, with each call explained in words.
  Dummy is face up after the opening lead and played by the declarer.
- Chicago scoring over four deals with the usual contract scoring; both
  partners score the win. No rubber scoring or claims yet.
- Bots bid a simple natural system and play by rules of thumb (in simulation
  they make about 57% of their contracts).

**Realm Duel** (2 players, [creature-duel.md](creature-duel.md))

- Both draft from 30 creatures, then make secret simultaneous picks.

**Realm Battle** (#34, Realm Duel's creatures for more players)

- 2 against 2 or 3 against 3, Sun (Amber, Violet, Lime) against Moon (Teal,
  Rose, Blue), or a free-for-all for 3-4.
- Everyone picks a creature, a style and a target. All fighters strike in
  Agility order; a hit on a fallen target goes to another enemy at random.
- Team mates see each other's picks and hands. Bots focus on the team's target.
- In team games, Mend heals and Shield covers whoever on the side is most hurt,
  itself included, and each side has a private chat tab and voice channel.
  Free-for-all keeps Realm Duel's abilities.

### Casino and hall

**Bingo** (#45, 90-ball, up to 8 players)

- One or two tickets each, a call every 4, 6 or 8 seconds with the traditional
  calls; mark yourself or auto-mark.
- One line, two lines, full house, shared on the same call.
- No turns (`noTurns`) and no replays (the calls come from the clock). 75-ball
  and a host pause are still to do.

**Roulette** (#44, European single zero, 1-8 players)

- Sessions of 10, 15 or 20 spins from 1,000 play chips.
- Straight up pays 35:1; red/black, odd/even and low/high 1:1; dozens and
  columns 2:1.
- Everyone bets then presses Done, and the wheel spins when all are done.
  Splits and corners are still to do. Has a bot.

**Craps** (#43, 1-8 players)

- Sessions of 20, 30 or 40 rolls from 1,000 play chips.
- Pass and don't pass before the come-out, odds up to 2x behind pass at true
  odds, and the one-roll field with 2 and 12 double.
- The shooter passes on a seven out. Clear takes back only this roll's bets.
- Come bets and place bets are still to do. Has a bot.

### Words and talking

**Letterworks** (2-4 players, [letterworks.md](letterworks.md))

- Crossword tiles: build words on a shared board from a private rack.

**Clue Words** (#46, 4 players in two teams)

- Amber and Violet are Sun; Teal and Rose are Moon. One clue-giver on each side
  sees the key to the 5×5 board: nine Sun words, eight Moon words, seven
  neutral and one spy.
- The clue-giver gives one word and a number. Their guesser reveals up to one
  more word than that number, stopping when they like.
- Finding every word wins; a neutral or enemy word passes the turn; the spy
  loses at once. Both team mates score the win.
- Clue-givers and watchers see the key, guessers only the words. Each side has
  a team chat its clue-giver can read but not write, so it can't carry answers.
- A rule bot gives safe clues and follows them; an AI player can use the
  server's model. No picture mode or custom word lists yet.

**What Am I?** (#48, 3-8 players)

- A talking party game: everyone sees your word but you. On your turn you ask a
  short question, the others answer yes, no or maybe with buttons and talk it
  over, then you guess.
- One turn each, one guess per question (a wrong one is free). A correct guess
  takes a place by how few questions it took, shared on a tie.
- Watchers see every word. The host picks a family word category or adds their
  own words, and can opt into a grown-up life deck (work, bills, commuting,
  hangovers; off by default).
- Responder bots answer truthfully from the word they can see, asker bots work
  through questions to a guess, and an AI player can use the server's model.
- Has replays and a rules picture.

**Fill the Blank** (#47, 3-8 players)

- One judge reads a question with a blank; everyone else slips in one of five
  hidden answer cards. They are read out anonymously with letters, and the
  judge picks a favourite and gives a point.
- One round per player; most points wins, ties share a place.
- Our own family deck plus host-added cards; no adult deck.
- A rule bot plays and judges; an AI player uses the server's model when one is
  configured. Watchers see the read-out but never a hand; no team chat, as it
  could carry answers. Has a rules picture and replays.

### Mystery and guessing

**Manor Mystery** (3-6 players, [manor-mystery.md](manor-mystery.md))

- The murder at Blackthorn Hall.

**Ship2Shore** (5-11 players, [ship2shore.md](ship2shore.md))

- A WW2 hidden-role game aboard the SS Marigold
  ([pieces](mockups/ship2shore-pieces.html)).
- Brings seat colours 7-11 (red, slate, gold, mint, plum) and team wins: every
  member of the winning faction scores 3.

**Who Dat?** (2 players, [who-dat.md](who-dat.md))

- Guess the face, with our own cast of 24.

### Board and real time

**Chinese checkers** (#41; 2, 3, 4 or 6 players on the 121-hole star)

- Steps and hop chains over anyone's marbles.
- The first to fill the opposite point wins; marbles that never moved count as
  filled once all your marbles are out of your own point.
- The rest are placed by marbles home, with a safety limit of 200 moves each.
- No team play yet. Has a bot.

**Paddle Duel** (#58, 2 players, called Pong until #215)

- The first real-time game: the server moves the ball on a fixed 10 Hz tick and
  players only hold a direction, so watchers see the same game live or with the
  room's delay.
- First to 7 by default (3 to 15). Bots at gentle, fair and strong (#105),
  asked after every tick.

**Bounty Board** (#95, prototype art)

- Chess with a Wild West shop. The Mayor must never be captured.
- $2 payday each turn (more when behind on piece value), captures pay by piece,
  and one gadget a turn (spurs, a long rifle, a lasso, an armoured vest and
  more; at most two per piece, none for the Mayor).
- Checkmate wins and the usual chess draws apply. Bots at gentle, fair and
  strong.

**Landgrab** (#117, property trading)

- Our own 24-space Port Briar board: six two-property districts, two ferries,
  two utilities.
- 1,500 to start and 200 for passing Start. Buy, auction, build 1-3 cottages
  then a lodge, trade, mortgage and settle debts.
- Harbour Post and Town Ledger cards. Three doubles or the Tide Lock space
  sends you to jail.
- Last player standing wins, or net worth after 20 rounds by default. Bots at
  gentle, fair and strong.

**Carpet Command** (working name, 2 players)

- Toy soldiers, Green against Brown, on a child's bedroom floor, eight figures
  a side. Fog of war can be turned off.
- Knock out every enemy figure, or have the most health after 15 turns each.

## The camera table (phase 2.4)

Not a game of its own but a room for **any real board game**
(`src/shared/games/cameratable.ts`, the stage in
`src/client/games/cameratable.tsx`; the plan is in [phase2.md](phase2.md)).
What it added to the contract, for any game that wants it:

- `seatsFor(config)`: the host picks how many seats (2 to 8), so the seats
  in use come from the settings; the room, lobby cards and admin list use
  them.
- `configError(raw)`: settings the host must fix rather than have quietly
  replaced (the camera table refuses an empty game name).
- `hostAct(...)` and the `hostAct` room message: actions with the host's
  powers, seated or not (passing the turn to anyone, any score, entering
  and withdrawing the result, ending without a result).
- `say` on an accepted action: lines the room posts in the table chat
  ("Kai rolled 4 + 5 = 9 (2d6)"). `ctx.names` and `ctx.host` give a game the
  players' and host's names for them.
- `keepsDroppedPlayers`: a player who drops out isn't put out after the
  grace minute; the game waits for them.
- `tableCamera`: the room can have a table camera device (below).
- `boardName(state)`: results are filed under the typed name too
  (`game_results.game_name`, and `game_key` for grouping: tidied and
  case-folded, so "CATAN " and "Catan" are one leaderboard).

The dice are the kit's d6 face for d6 and a numbered shape for d4, d8, d10,
d12 and d20; up to 10 dice a roll, drawn with `randInt` from the room's
random numbers. The score pad is whole numbers up to 99,999; the host edits
any score and players their own (a host rule turns that off).

Leaderboards get a tab per game automatically (from the game list), and "All
games" adds them up. The project overview page waits until these are in, so
it shows phase 1 complete.
