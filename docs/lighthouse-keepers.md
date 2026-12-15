# Lighthouse Keepers (design draft, 2026-12-15, #35)

A co-operative family game for 2-5 keepers of mixed ages, about 15 minutes.
Everyone keeps the coast lit through one storm night. Everyone wins or loses
together, so nobody is the bad guy and nobody is out early.

Picked for: the family-fun pick from #35. It is the one idea with no
opponents, so it suits a table with a young child and a grandparent, and it
tests the room's hidden views (only the Watch keeper sees the ships) without
any player being left out.

## The setting (ours)

The Gull Point light: five beacons on a headland, A to E, on a stormy night.
Ships come in from the dark. The lamp oil is one shared tank in the lighthouse,
and the storm keeps putting the lights out.

## Pieces

- **Five beacons**, A to E, each with a light level from 0 to 3 (shown as 0-3
  lamp icons).
- **Oil tank**: 12 drops, shared.
- **Wreck marks**: 3 at the start. A wreck takes one away.
- **Storm deck** (12 cards): *Gust* (a random beacon loses a level), *Mist*
  (the next ship needs one more level), *Calm* (+2 oil), *Cracked lens* (one
  beacon can't be trimmed this hour).
- **Ship deck** (12 ships, two per hour): each needs one beacon at a set
  level.

## Starting set-up

- Each keeper has a **keeper card** for one beacon. With two keepers, each
  takes two beacons. With five, one each.
- The **Watch** starts with the youngest keeper and passes clockwise each hour.

## The night (six hours)

Each hour, in this order:

1. **Storm.** Flip one storm card and apply it.
2. **Watch.** The Watch keeper sees the hour's two ships in private: which
   beacon each needs, and at what level. They may share it with the others,
   by voice, by table chat, or not at all.
3. **Keep the light.** Each keeper takes one action in turn:
   - **Trim** (1 oil): +1 level on your own beacon (max 3).
   - **Carry** (1 oil): +1 level on a beacon next to yours.
   - **Rest** (free): nothing.
4. **Ships come in.** Each ship sails in on its beacon. At or above its level,
   it is safe. Below it, it is a wreck: take away one wreck mark.

## How it ends

- **Win** after six hours with at least 9 of the 12 ships safe and at least
  one wreck mark left.
- **Lose** the moment the third wreck mark is taken.
- **Stars** for family play: 1 star for a win, 2 for 11 safe ships, 3 for all
  12 safe with at least two marks left. No individual scores: the stars are
  the whole table's.

## What's hidden per seat

- Only the **Watch** keeper sees the upcoming ships. Everyone else sees
  "Watch: <name>" and nothing more.
- Oil, beacon levels, storm cards and wreck marks are public.

## What watchers see

The board, the storm and the wreck marks, as the keepers do. Open question
below on whether the Watch panel is shown to watchers, since live hints in
chat would let them coach the table.

## Bots and AI fill seats

- **Bot keeper:** trims its own beacon when it is below the next ship's level;
  otherwise carries to the neighbour that is lowest; otherwise rests.
- **Bot Watch:** shares the two ships in the table chat, so a table with bots
  still gets the hint.
- **AI player:** later, can say the hint in plain words for a child who
  doesn't read yet.

## Phone layout notes

- **Top:** the five beacons in a row, each with its lamp icons, and beside
  them the oil gauge and three wreck marks.
- **Middle:** the two ships of this hour (the Watch keeper's panel shows them
  in full, the others see only a silhouette), and the storm card.
- **Bottom:** your keeper card, with three large buttons (Trim, Carry, Rest).
- For under-8s: each beacon and ship has a colour, so a child can match a ship
  to a beacon without reading. Words are optional.

## Open questions

- **Two players.** Each keeps two beacons; should the game be shorter (four
  hours) to stay at about 15 minutes?
- **Watchers and the Watch panel.** Show it live, or only when the ships come
  in? Recommended: after the ships come in, so watchers can't coach.
- **Difficulty.** Six hours, twelve ships and 12 oil are starting numbers to
  tune by playtest, with bots as the first testers.
- **Versus other co-op games.** Co-op board games with a shared threat are a
  common shape; the test is whether the lamp-level puzzle and the Watch's
  private hint feel like our own.
