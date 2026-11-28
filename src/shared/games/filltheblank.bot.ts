// A Fill the Blank computer player (#104). A model can judge which answer is
// funniest, but a rule bot only has the question and its own hand: it scores
// cards by how well their words fit the question, avoids playing its own card
// as judge, and adds a little randomness so it doesn't always pick the same
// one. It sees only the seat's own view, so it can't peek at other hands or at
// who wrote an anonymous answer.

import type { BotLevel } from '../bots';
import type { SeatId } from '../game';
import type { FillBlankView } from './filltheblank';

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'is', 'was', 'are', 'with', 'for', 'your', 'our', 'their', 'you', 'it', 'that', 'this', 'who', 'what', 'when', 'every', 'some', 'one', 'best', 'worst', 'very']);

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
}

/** A rough fit between a card and a question: shared words count, and a card
 *  that can drop straight into the blank counts a little more. */
export function fit(question: string, card: string): number {
  const want = new Set(words(question.replace(/___/g, ' ')));
  const have = words(card);
  let score = 0;
  for (const w of new Set(have)) if (want.has(w)) score += 4;
  const article = /^(an?|the)\s/i.exec(question.replace(/___/g, '').trim());
  if (article && new RegExp(`^${article[1]}\\s`, 'i').test(card.trim())) score += 1;
  return score + Math.min(card.length, 50) / 100;
}

/** Index of the card to play, from the seat's own hand only. */
export function chooseCard(hand: string[], question: string, random: () => number, level: BotLevel = 'fair'): number {
  const jitter = level === 'strong' ? 0 : level === 'gentle' ? 1.2 : 0.35;
  let best = 0, bestScore = -Infinity;
  for (let i = 0; i < hand.length; i++) {
    const score = fit(question, hand[i]) + random() * jitter;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

export function fillBlankBot(view: unknown, seat: SeatId, random: () => number, _words?: unknown, level: BotLevel = 'fair'): unknown | null {
  const v = view as FillBlankView;
  if (v.result || !v.hand || !v.due.includes(seat)) return null;

  if (v.phase === 'play') {
    if (!v.hand.length) return null;
    return { type: 'play', card: chooseCard(v.hand, v.question, random, level) };
  }

  if (v.phase === 'judge' && v.plays.length) {
    let best = 0, bestScore = -Infinity;
    for (let i = 0; i < v.plays.length; i++) {
      const text = v.plays[i].text;
      // The judge knows its own card; it must not award itself the point.
      if (v.played && text === v.played) continue;
      const score = fit(v.question, text) + random() * (level === 'strong' ? 0 : 0.5);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    return { type: 'pick', play: best };
  }
  return null;
}
