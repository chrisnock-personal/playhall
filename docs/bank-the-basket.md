# Bank the Basket (design draft, 2026-12-15, #35)

Formerly "Picnic Panic" (renamed in #164, because that title is used by
published games).

A quick push-your-luck family game for 2-6 players, about 10 minutes. Take
bites from a shared picnic basket, and bank your food before the pests get it.
Ants, wasps and rain end your turn, each in its own way.

Picked for: the third idea, chosen by me. It is the quickest and simplest of
the family ideas, with one decision per turn (take one more bite, or bank it),
so it is an easy first test of bots as opponents and of a phone-sized layout.

## Pieces

- **Basket deck** of 42 cards, shuffled, kept face down:
  - **Food**, 30 cards: 6 cakes (3 points), 12 sandwiches (2 points), 12
    apples (1 point).
  - **Pests**, 12 cards: 4 ants, 4 wasps, 4 rain clouds.
- **Discard pile**, face up: pests drawn so far.
- **Hamper** per player: the food each has banked, face up for all to see.

## A turn

1. **Take a bite:** draw one card from the basket.
   - **Food:** put it on your plate. It is unbanked and only yours for this
     turn. Food never goes back into the basket.
   - **Pest:** your turn ends at once, and the pest goes to the discard pile.
     Each pest has its own effect:
     - **Ant:** you lose your whole plate.
     - **Wasp:** you lose only the cakes on your plate. Sandwiches and apples
       stay.
     - **Rain:** you lose your whole plate. Then every pest in the discard
       pile (ants, wasps and rain clouds alike) goes back into the basket,
       and the basket is shuffled. Only pests go back; eaten food never does.
2. **Or bank it:** move your whole plate into your hamper, safe, and end
   your turn.
3. You may bite again as long as you don't bank. Each bite is a choice.

Turns pass clockwise.

## How it ends

- The picnic ends when **every food card has been drawn** (banked or lost),
  or when only pests are left in the basket. Any player mid-turn then banks
  their plate.
- **Winner:** most points in the hamper. A tie shares first place.
- Length check: 30 food cards at about two or three per turn gives about 10-12
  turns, a little under 10 minutes with four to six players.

## What's hidden per seat

Nothing is secret: the basket order is hidden from everyone, and each
player's plate and hamper are public. That is the point of the game, and it
keeps the table talk light, as it is for children.

## Watchers

They see the hampers, the plates and the basket and discard counts (food
left, pests in the basket, pests in the discard pile).

## Bots and AI fill seats

- **Bot player:** banks when the plate reaches 5 points, or sooner when the
  pests still in the basket outnumber the food left.
- **Bot difficulty:** an "easy" bot banks at 3 points; a "hard" bot works out
  the pest odds from the cards in the discard pile.
- **AI player:** later, can call out what is in the basket in plain words,
  which is good for young players.

## Phone layout notes

- **Basket:** a face-down pile with a count of food left and pests left in it.
- **Discard:** the pests drawn so far, face up, so everyone sees what rain
  would bring back.
- **Your plate:** the cards you have bitten, with their points, and a running
  total.
- **Two big buttons:** Take a bite, Bank it. Bank is the stronger colour, so
  it is easy to find for a child.
- **Hampers:** a row of everyone's banked food at the bottom.

## Open questions

- **Pest count.** Twelve pests in 42 is a starting guess. Tune it so a turn
  lasts about two bites on average.
- **Rain.** As drafted, rain returns every discarded pest and reshuffles. The
  alternative (rain only returns its own kind) is simpler to explain but gives
  less risk back to the table.
- **Wasp.** Losing only the cakes is the simplest "different effect". Check
  that a wasp isn't a free pass on sandwiches.
- **Genre.** Push-your-luck games are a common shape. The test is whether the
  picnic theme, the pests and the rain rules feel like our own.
