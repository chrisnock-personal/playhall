# Landgrab

A property-trading board game of our own, for 2-6 players. The board, place
names, cards and rules are ours; the shape (roll, buy, build, trade, auction)
is the genre. Designed and built for issue #117 (PR #127), with the rule engine
in `src/shared/games/landgrab.ts`.

A game takes about 15-25 minutes. It normally ends after a fixed number of
rounds and is scored on net worth, so it doesn't run until one player owns
everything.

## The board: Port Briar

24 spaces, so a lap is quick and rent escalates fast: six two-property
districts, two ferries, two utilities, three event spaces and four corners.

| # | Space | Kind | Group / price |
|---|---|---|---|
| 0 | Start | corner | collect 200 |
| 1 | Old Town | district | Old Town, 60 |
| 2 | Old Wharf | district | Old Town, 60 |
| 3 | Harbour Post | event | Harbour Post card |
| 4 | North Ferry | ferry | 200 |
| 5 | Dockside | district | Dockside, 100 |
| 6 | Pier Lane | district | Dockside, 100 |
| 7 | Tide Dues | tax | pay 100 |
| 8 | Tide Lock | corner | Jail / Just visiting |
| 9 | Market Row | district | Market Row, 140 |
| 10 | Stall Street | district | Market Row, 140 |
| 11 | Fresh Water | utility | 150 |
| 12 | South Ferry | ferry | 200 |
| 13 | Uptown | district | Uptown, 180 |
| 14 | High Street | district | Uptown, 180 |
| 15 | Town Ledger | event | Town Ledger card |
| 16 | Safe Mooring | corner | Free parking, collects nothing |
| 17 | Hillcrest | district | Hillcrest, 220 |
| 18 | Ridge Road | district | Hillcrest, 220 |
| 19 | Harbour Light | utility | Utilities, 150 |
| 20 | Fog Warning | corner | go to Tide Lock |
| 21 | Crown Heights | district | Crown Heights, 260 |
| 22 | Crown Lane | district | Crown Heights, 260 |
| 23 | Town Ledger | event | Town Ledger card |

## Money

- Start with 1,500 cash and collect 200 each time you pass Start.
- Two dice. Doubles give another roll; three doubles in a row send you to
  Tide Lock.
- The one tax (Tide Dues 100) goes to the bank. Safe Mooring
  collects nothing, which keeps the economy stable.

## Rent and building

Unimproved rent is a tenth of the price, doubled when one player owns the
whole two-property district. Each cottage and the lodge cost half the price.
Rent by build level (none, 1-3 cottages, lodge):

| Price | None | 1 | 2 | 3 | Lodge |
|---|---|---|---|---|---|
| 60 | 6 | 30 | 90 | 160 | 250 |
| 100 | 10 | 50 | 150 | 250 | 350 |
| 140 | 14 | 70 | 200 | 320 | 450 |
| 180 | 18 | 90 | 250 | 400 | 550 |
| 220 | 22 | 110 | 300 | 460 | 650 |
| 260 | 26 | 130 | 360 | 520 | 750 |

- Build only on a complete district, and build evenly across it (one cottage
  on each before a second anywhere). A lodge needs the full set as well.
- A district with a mortgaged property can't be built on.
- Ferries: rent 25 with one, 50 with both. Utilities (Fresh Water and
  Harbour Light): four times the dice roll with one works, ten times when
  one player owns both.
- Mortgage a property for half its price, and unmortgage it for 55%. A
  mortgaged property collects no rent.

## Cards

Harbour Post and Town Ledger each have eight cards, shuffled with the
server's randomness so replays work. Drawn cards go to a discard pile and
are reshuffled when the deck runs out.

- **Harbour Post:** advance to Start and collect 200; collect 50; pay 50;
  Get Out of Tide Lock Free; go to Tide Lock; collect 100; boat repairs
  (25 per cottage, 100 per lodge); advance to North Ferry and buy if you
  want it.
- **Town Ledger:** collect 100; doctor's bill 50; Get Out of Tide Lock Free;
  go to Tide Lock; street repairs (40 per cottage, 115 per lodge); collect
  50; advance to Safe Mooring; pay each player 20.

## Tide Lock

Get out by rolling doubles, paying the 50 fine, or using a Get Out of Tide
Lock Free card. After three turns inside you must pay the fine and move on.

## Auctions

Declining to buy a property sends it to auction straight away. Bidding goes
clockwise from the player who declined: bid 10 more, bid 50 more, or pass.
Passing is final for that auction, and the highest bid wins when only the
leader is left. If the move timer runs out on your bid, you auto-pass.

## Trades

On your turn you can offer one trade to another player: properties and cash
each way. The recipient's turn becomes accepting or declining, so nobody
waits on a negotiation; if their timer runs out the offer auto-declines.
Only one offer is open at a time.

## Debt and bankruptcy

If you can't pay rent, a tax or a card, you enter a debt phase: sell
buildings (cheapest first, evenly within a district), then mortgage
properties, until the debt is covered. A player who still can't pay goes
bankrupt; their property passes to the creditor or the bank.

## End of the game

The room sets the length: 5-60 rounds, 20 by default (`rounds`). When the
last round finishes, players are ranked by net worth: cash, plus each
property's mortgage value, half of each building's cost, and 50 per held Get
Out of Tide Lock Free card. Ties are broken by cash, then by properties held.

A game also ends early when only one player is solvent: last player standing
wins. Playhall's usual placings (3 / 1 / 0) apply.

## Bots and replays

Rule bots at gentle, fair and strong (`src/shared/games/landgrab.bot.ts`) buy,
build and trade; the balance script is `scripts/landgrab-bots.ts`. The module
is wrapped in `withHistory`, and all dice and shuffles come from `randInt`, so
a finished game replays from its history.

## Saved v1 games

Space 19 was Harbour Tax until #137 put the second works (Harbour Light)
there. Tax spaces can't be owned, so no v1 save has an entry for 19: a v1
game in progress loads with Harbour Light unowned and buyable, and play
continues. One caveat: a v1 recorded history can't be replayed faithfully,
because a roll that landed on the old tax now offers to buy the works
instead; finished games are unaffected.
