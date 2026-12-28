// A Clue Words computer player (#102). The clue-giver only offers clues whose
// whole word group is its own team's words, so the guesser can follow them
// without seeing the key; the guesser uses the same word associations to pick
// from the board. An LLM player uses the same ideas as numbered options, with
// the rule bot covering any illegal or slow answer.

import type { BotLevel } from '../bots';
import type { SeatId } from '../game';
import { type ClueWordsView, type CwTeam, teamOf } from './cluewords';

/** Clue words are never on the board, and group the family words by everyday
 *  ideas. A group is only offered when every unrevealed card in it belongs to
 *  the clue-giver's team. */
export const CLUE_GROUPS: Record<string, string[]> = {
  ANIMAL: ['BIRD', 'DOLPHIN', 'EAGLE', 'FISH', 'FROG', 'FEATHER', 'HORSE', 'LION', 'PARROT', 'TIGER', 'WHALE', 'ZEBRA'],
  WILD: ['DESERT', 'FARM', 'FOREST', 'ISLAND', 'MOUNTAIN', 'COAST', 'LAKE', 'RIVER', 'TENT', 'FIRE', 'SNOW'],
  MELODY: ['DANCE', 'DRUM', 'GUITAR', 'MUSIC', 'PIANO', 'TRUMPET', 'VIOLIN'],
  TOOLS: ['CAMERA', 'COMPASS', 'HAMMER', 'KETTLE', 'KEY', 'MAP', 'TELESCOPE', 'BUTTON', 'CROWN', 'ENGINE', 'ROBOT'],
  PLAY: ['BICYCLE', 'CIRCUS', 'DRAGON', 'FOOTBALL', 'GHOST', 'KITE', 'MAGIC', 'PIRATE', 'PUZZLE', 'STORY', 'WIZARD'],
  FOOD: ['CARROT', 'COFFEE', 'GRAPE', 'HONEY', 'LEMON', 'ORANGE', 'SPICE', 'STRAWBERRY'],
  OCEAN: ['ANCHOR', 'COAST', 'DOLPHIN', 'FISH', 'HARBOUR', 'ISLAND', 'LAKE', 'RAINBOW', 'RIVER', 'SAIL', 'SHIP', 'WATER', 'WHALE'],
  HOME: ['BOOK', 'BUTTON', 'CANDLE', 'CASTLE', 'FENCE', 'GATE', 'HAT', 'JAR', 'KETTLE', 'LIBRARY', 'MARKET', 'MUSEUM', 'PAINT', 'POCKET', 'SCHOOL', 'SHOE', 'TABLE', 'UMBRELLA', 'WINDOW', 'WOOD'],
  SKY: ['BIRD', 'CLOUD', 'FEATHER', 'GLOBE', 'KITE', 'MOON', 'RAINBOW', 'SNOW', 'SOLAR', 'STORM', 'SUN', 'TELESCOPE', 'UMBRELLA', 'WIND'],
  PLANT: ['FLOWER', 'FOREST', 'GARDEN', 'LEMON', 'ORANGE', 'PALM', 'TREE', 'WOOD'],
  SHAPE: ['CASTLE', 'CROWN', 'DIAMOND', 'FLAG', 'GLOBE', 'PAINT', 'POCKET', 'SILVER', 'TRUMPET'],
};

export interface ClueIdea { word: string; count: number; cards: number[] }

/** Clues the spymaster can give safely, from its own view of the key. */
export function clueIdeas(view: ClueWordsView, team: CwTeam, maxCount = 2): ClueIdea[] {
  const out: ClueIdea[] = [];
  for (const [word, members] of Object.entries(CLUE_GROUPS)) {
    if (view.cards.some((c) => c.word === word)) continue; // not a word on the board
    const matches = view.cards.flatMap((c, i) => !c.revealed && members.includes(c.word) ? [i] : []);
    if (!matches.length || matches.some((i) => view.cards[i].kind !== team)) continue;
    const cards = matches.slice(0, maxCount);
    if (cards.length && onlyOwnCandidates(view, word, team)) out.push({ word, count: cards.length, cards });
  }
  // Fallback: a made-up compound of two of this side's words. The guesser
  // bot reads compound clues by looking for board words inside them.
  const mine = view.cards.flatMap((c, i) => !c.revealed && c.kind === team ? [i] : []);
  for (let a = 0; a < Math.min(mine.length, 8); a++) {
    for (let b = a + 1; b < Math.min(mine.length, 8); b++) {
      const word = view.cards[mine[a]].word + view.cards[mine[b]].word;
      if (word.length <= 40 && !view.cards.some((c) => c.word === word) && onlyOwnCandidates(view, word, team)) {
        out.push({ word, count: 2, cards: [mine[a], mine[b]] });
      }
    }
  }
  return out;
}

// A clue is only safe if every board word the guesser could read from it belongs to this team.
// guessCandidates also matches board words inside a compound, so a neutral or opposing word inside
// the compound would otherwise be offered to the guesser.
function onlyOwnCandidates(view: ClueWordsView, word: string, team: CwTeam): boolean {
  return guessCandidates(view, word).every((i) => view.cards[i].kind === team);
}

/** Board words a guesser can reasonably take from a clue, without the key. */
export function guessCandidates(view: ClueWordsView, word: string): number[] {
  const group = CLUE_GROUPS[word] ?? [];
  const out = view.cards.flatMap((c, i) => {
    if (c.revealed) return [];
    return group.includes(c.word) || (c.word !== word && word.includes(c.word)) ? [i] : [];
  });
  return [...new Set(out)];
}

export function clueWordsBot(view: unknown, seat: SeatId, random: () => number, _words?: unknown, level: BotLevel = 'fair'): unknown | null {
  const v = view as ClueWordsView;
  const team = teamOf(seat);
  if (v.result || !v.you || team === null) return null;

  if (v.phase === 'clue') {
    if (seat !== v.spymaster[v.turnTeam]) return null;
    const max = level === 'strong' ? 3 : level === 'gentle' ? 1 : 2;
    const ideas = clueIdeas(v, v.turnTeam, Math.min(max, v.target[v.turnTeam] - v.found[v.turnTeam]));
    if (!ideas.length) return null; // the room's timeout ends the turn
    const pick = ideas[Math.floor(random() * ideas.length)];
    return { type: 'clue', word: pick.word, count: pick.count };
  }

  if (v.phase === 'guessing') {
    if (team !== v.turnTeam || seat === v.spymaster[v.turnTeam] || !v.clue || v.clue.by !== team) return null;
    if (v.clue.left <= 1) return { type: 'stop' }; // don't spend the bonus guess
    const candidates = guessCandidates(v, v.clue.word);
    if (!candidates.length) return { type: 'stop' };
    return { type: 'guess', card: candidates[Math.floor(random() * candidates.length)] };
  }
  return null;
}
