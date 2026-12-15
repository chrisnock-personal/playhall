# Picnic Panic (design draft, 2026-12-15, #35)

A quick push-your-luck family game for 2-6 players, about 10 minutes. Take
bites from a shared picnic basket, and stop in time to keep your food. The
ants, wasps and rain end your turn.

Picked for: the third idea, chosen by me. It is the quickest and simplest
of the family ideas, with one decision per turn (take one more bite, or
bank it), so it is an easy first test of bots as opponents and of a
phone-sized layout.

## Pieces

- **Basket deck** of 42 cards, shuffled, kept face down:
  - **Food**, 30 cards: 6 cakes (3 points), 12 sandwiches (2 points), 12
    apples (1 point).
  - **Pests**, 12 cards: 4 ants, 4 wasps, 4 rain clouds.
- **Hamper** per player: the food each has banked, face up for all to see.

## A turn

1. Take a bite: draw one card from the basket.
   - **Food:** add it to your plate (unbanked food, for this turn only).
   - **Pest:** your turn ends at once. Your unbanked plate is lost. Rain also
     washes the picnic: the pest cards are put back into the basket, shuffled,
     and the ones that were eaten stay out of play.
2. Or **bank it**: move your whole plate into your hamper, safe, and end
   your turn.
3. You can bite again as long as you don't bank. Each bite is a choice.

Turns pass clockwise. Every card drawn in a turn is out of the basket for
good, except what rain puts back.

## How it ends

- The picnic ends when the basket runs out, or when it can't cover a full
  turn. Playtests set the target number of turns; a starting guess is three
  rounds around the table.
- **Winner:** most points in the hamper. A tie shares first place.
- **Watchers** see the hampers and the basket count; a quick game also
  shows the cards eaten.

## What's hidden per seat

Nothing is secret: the basket order is hidden from everyone, and each
player's plate and hamper are public. That is the point of the game, and it
keeps the table talk light, as it is for children.

## Bots and AI fill seats

- **Bot player:** banks when the plate reaches 5 points, or sooner when the
  pests left in the basket are more than the food left.
- **Bot difficulty:** an "easy" bot banks at 3 points; a "hard" bot works out
  the pest odds from the cards eaten so far.
- **AI player:** later, can call out what is in the basket in plain words,
  which is good for young players.

## Phone layout notes

- **Basket:** a face-down pile with a count and the pest count left (once
  rain has put cards back, both change).
- **Your plate:** the cards you have bitten, with their points, and a running
  total.
- **Two big buttons:** Take a bite, Bank it. Bank is the stronger colour, so
  it is easy to find for a child.
- **Hampers:** a row of everyone's banked food at the bottom.

## Open questions

- **Pest count.** Twelve pests in 42 is a starting guess. Tune it so a turn
  lasts about two bites on average.
- **Rain.** Does rain put the pests back (as drafted), or do the eaten cards
  stay out? Putting them back makes the basket last longer.
- **Length.** The basket runs out after about 12 turns. Check it stays about
  10 minutes with six players.
- **Genre.** Push-your-luck games are a common shape. The test is whether the
  picnic theme, the pests and the rain rules feel like our own.
