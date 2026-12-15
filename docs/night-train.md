# The Night Train (design draft, 2026-12-15, #35)

A hidden-role game for 5-10 players aboard the *Blue Star* sleeper, from the
capital to the coast. Passengers try to catch the thieves before the last
station; the thieves rob compartments by night. About 20-25 minutes.

Picked for: the hidden-role pick closest to Ship2Shore's engine. It reuses
rounds, a day vote and private night actions, so it can be built on the same
pieces, and it is a cheaper first test of the hidden-role shape than a new
game from scratch.

## The setting (ours)

The model (fixed in #164): the train has six carriages, one per night. Each
carriage has **one compartment per seat** (so 5-10 compartments, one for every
player at the table), and each compartment holds **one jewel** at the start of
its carriage. The thieves want four jewels before the train reaches the coast.

A carriage is a fresh set of compartments: a compartment robbed in one
carriage is refilled in the next (the passengers' belongings are on the
train, not in a single trunk). So each compartment can be robbed once per
carriage, and the robberies carry the story from night to night.

A player put off at a station leaves the train, but their compartment stays
on it. It keeps its jewel and can still be robbed in later carriages, and its
owner is still named in the notice. The strip keeps that seat's tile, greyed
out, so the number of compartments never changes.

## Roles (dealt in secret)

| Players | Inspector | Thief | Accomplices | Passengers |
|---|---|---|---|---|
| 5-6 | 1 | 1 | 0 | 3-4 |
| 7-8 | 1 | 1 | 1 | 4-5 |
| 9-10 | 1 | 1 | 2 | 5-6 |

- **Inspector** (a passenger): once a night, checks one person's papers
  (learns whether they are on the thieves' side). Nobody else learns this.
- **Thief**: chooses which compartment to rob each night. A thief can't rob
  their own compartment or another thief's.
- **Accomplice**: chooses which compartment the Inspector's check is blocked
  for that night (the check returns nothing).
- Thieves know each other; the Inspector and passengers know only their own
  role.
- **If the Thief is put off:** the lowest-seated Accomplice still aboard takes
  over the robbing from the next night, and stops blocking. Any other
  Accomplice keeps blocking. With no Accomplice left aboard, nobody robs, and
  the passengers win (every thief is off the train).

## The night

Six carriages, so six nights. Each night, in this order:

1. **Night actions** (private, at the same time): the Thief picks a
   compartment to rob, each Accomplice picks a compartment to block, and the
   Inspector picks one person to check. Each player sees only their own action.
   One robbery per night at most, so six nights give at most six jewels.
2. **Morning.** The robbery is shown to everyone: a jewel was taken from
   compartment X, and its owner is named. Who robbed it stays secret. The
   Inspector's check is shown to the Inspector alone.
3. **Day.** The passengers talk (table chat or voice) for a timer. Then
   everyone votes to put one person off at the next station. The most votes
   goes; a tie puts nobody off.

A compartment can be robbed once per carriage. At the start of the next
carriage every compartment holds a jewel again. Robbed owners are named only
in that morning's notice.

## How it ends

- **Passengers win** when every thief is off the train, or after six
  carriages with fewer than four jewels taken.
- **Thieves win** when they hold four jewels, or when thieves aboard equal
  or outnumber everyone else still aboard.
- **Scoring:** the winning side's players score 3 each (a team win, like
  Ship2Shore). The Inspector scores +1 if they checked a thief.

## What's hidden per seat

- Your role, always.
- Your night action until the morning reveal.
- The Inspector's checks: only the Inspector.
- Once removed, you see everyone's roles, and you may talk with the other
  watchers. You may not vote or act.

## What watchers see

Carriages, robberies, votes and who was put off, live. Night choices stay
hidden until the morning reveal. Roles are shown to watchers as they leave
the train, same as players.

## Bots and AI fill seats

- **Bot passenger:** votes for the person with the most accusations in the
  table chat, or at random if none.
- **Bot Thief:** robs the compartment whose owner has said the least, never a
  thief.
- **Bot Accomplice:** blocks the Inspector's likely pick (the person who has
  been accusing the most).
- **Bot Inspector:** checks the person with the most votes against them, who
  hasn't been checked yet.
- **AI player:** later, could write the accusations and defences in plain words.

## Phone layout notes

- **Carriage strip** at the top: one compartment tile per seat (5-10 tiles),
  each with a jewel or a gap for the robbery.
- **Night screen:** shown only to players with a night action, with the
  compartments as tap targets. Everyone else sees "Sleeping".
- **Morning:** a short robbery notice (no names but the victim's).
- **Day:** the vote buttons on the compartments, plus the chat.

## Open questions

- **Ties in the vote.** Recommended: nobody goes. A simpler alternative is
  to remove the one who was earliest to accuse.
- **Inspector's result detail.** Thief or thief-side (thieves and
  accomplices)? Recommended: thief-side, so the Inspector can't tell an
  accomplice from a thief and the game stays a guessing game.
- **Length.** Six nights is a starting point. Playtest to see whether the
  day vote drags.
- **Difference from Ship2Shore.** Both are team hidden-role games. The night
  train has no factions or charts and removes players by vote, not by the
  sharks. Check whether the two feel too alike when both are in a room list.
