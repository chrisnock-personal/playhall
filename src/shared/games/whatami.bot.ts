// A What Am I? computer player (#103). Responder bots see the asker's word in
// their own view and answer common yes/no questions accurately. An asker bot
// asks about one word from the built-in deck at a time and guesses as soon as
// everyone said yes; an LLM can do the same with numbered options.

import type { BotLevel } from '../bots';
import type { SeatId } from '../game';
import { letters, wordsFor, type Answer, type WhatAmIView } from './whatami';

export const CANDIDATES = wordsFor({ players: 0, category: 'mixed', custom: [] });

const GROUPS: Record<string, string[]> = {
  animals: ['ELEPHANT', 'KANGAROO', 'DOLPHIN', 'PENGUIN', 'GIRAFFE', 'TORTOISE', 'BUTTERFLY', 'OCTOPUS', 'HAMSTER', 'EAGLE', 'CROCODILE', 'OWL'],
  food: ['PIZZA', 'TACO', 'PANCAKE', 'POPCORN', 'ICE CREAM', 'SUSHI', 'WAFFLE', 'CHOCOLATE', 'BANANA', 'CARROT', 'MUFFIN', 'NOODLES'],
  jobs: ['TEACHER', 'DOCTOR', 'CHEF', 'PILOT', 'FARMER', 'ARTIST', 'PLUMBER', 'DENTIST', 'ASTRONAUT', 'LIBRARIAN', 'BAKER', 'ENGINEER'],
  characters: ['CINDERELLA', 'SNOW WHITE', 'RAPUNZEL', 'ROBIN HOOD', 'DRACULA', 'FRANKENSTEIN', 'MOBY DICK', 'PINOCCHIO', 'ALADDIN', 'HERCULES', 'PETER PAN', 'ODYSSEUS'],
};
const inGroup = (word: string, group: string[]) => group.includes(word.toUpperCase());

/** A truthful answer from the responder's own view, which includes the
 *  asker's word. Questions the rule bot doesn't understand get "maybe". */
export function answerQuestion(question: string, word: string): Answer {
  const q = question.toLowerCase();
  const w = word.toUpperCase();
  if (/animal|creature|insect|bird/.test(q)) return inGroup(w, GROUPS.animals) ? 'yes' : 'no';
  if (/food|eat|drink|sweet|meal|dessert/.test(q)) return inGroup(w, GROUPS.food) ? 'yes' : 'no';
  if (/person|people|job|human|profession|work/.test(q)) return inGroup(w, GROUPS.jobs) ? 'yes' : 'no';
  if (/story|fiction|character|book|movie|fairytale|fairy tale/.test(q)) return inGroup(w, GROUPS.characters) ? 'yes' : 'no';
  const asked = /(?:is it|are you) (?:a|an|the)?\s*(.+?)\??$/.exec(q);
  if (asked) return letters(asked[1]) === letters(w) ? 'yes' : 'no';
  return 'maybe';
}

/** A word the asker can guess now: the last "Is it X?" everyone answered yes
 *  to. The answer summary is in the log, so this needs no hidden state. */
export function inferredWord(view: WhatAmIView): string | null {
  const q = view.roundQuestions;
  const summary = view.log.find((line) => line.startsWith(`Q${q} —`));
  if (!summary) return null;
  const answers = [...summary.matchAll(/: (yes|no|maybe)/g)].map((m) => m[1]);
  if (answers.length !== view.order.length - 1 || !answers.every((a) => a === 'yes')) return null;
  const asks = view.log.filter((line) => / asks: Is it .+\?$/.test(line));
  const last = asks[asks.length - 1]?.match(/Is it (.+)\?$/)?.[1];
  if (!last) return null;
  const word = CANDIDATES.find((c) => letters(c) === letters(last));
  return word ?? null;
}

/** The next word to check, cycling through the built-in deck. */
export function nextCandidate(view: WhatAmIView): string {
  return CANDIDATES[view.roundQuestions % CANDIDATES.length];
}

export function whatAmIBot(view: unknown, seat: SeatId, _random: () => number, _words?: unknown, _level?: BotLevel): unknown | null {
  const v = view as WhatAmIView;
  if (v.result || !v.you || !v.due.includes(seat)) return null;

  if (v.phase === 'answers') {
    const word = v.words[v.guesser!];
    if (!word || !v.question) return null;
    return { type: 'answer', answer: answerQuestion(v.question, word) };
  }

  if (v.phase === 'question' && seat === v.guesser) {
    if (v.roundQuestions && !v.guessed) {
      const word = inferredWord(v);
      if (word) return { type: 'guess', word };
    }
    const word = nextCandidate(v);
    return { type: 'question', text: `Is it ${word.toLowerCase()}?` };
  }
  return null;
}
