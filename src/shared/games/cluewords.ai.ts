// Clue Words for AI players (#102): the clue-giver sees the key and gets safe
// one-word clues as numbered options; guessers see only the words and clue,
// and choose a board word (or stop). Table talk stays off, since a clue-giver
// must not pass hints outside the clue.

import type { AiGame, AiOption } from '../ai';
import type { SeatId } from '../game';
import { TEAM_NAMES, type ClueWordsView } from './cluewords';
import { clueIdeas, guessCandidates } from './cluewords.bot';

function describe(view: unknown, seat: SeatId, names: Record<SeatId, string>): string {
  const v = view as ClueWordsView;
  const n = (p: SeatId) => (p === seat ? 'you' : names[p] ?? p);
  const lines = [
    `You are ${names[seat] ?? seat}, playing Clue Words on the ${TEAM_NAMES[v.teams[seat]]} team: ${n(v.spymaster[v.teams[seat]])} gives the clues.`,
    `It is ${TEAM_NAMES[v.turnTeam]}'s turn; your side has found ${v.found[v.teams[seat]]} of ${v.target[v.teams[seat]]} words.`,
    `The board: ${v.cards.map((c, i) => `${i + 1}. ${c.word}${c.revealed ? ' (revealed)' : ''}`).join(', ')}.`,
  ];
  if (v.phase === 'clue') {
    if (seat === v.spymaster[v.turnTeam]) {
      lines.push('You can see the key: ' + v.cards.map((c, i) => `${i + 1}. ${c.word} = ${c.kind ?? 'unknown'}`).join(', ') + '.');
      lines.push('Give a single word that describes several of your side’s words, and a number. Never say a word on the board.');
    } else {
      lines.push('Your clue-giver is choosing a clue now. Don’t say anything that could help the other side.');
    }
  }
  if (v.clue) lines.push(`The clue is “${v.clue.word}” for ${v.clue.count}; ${v.clue.left} guess${v.clue.left === 1 ? '' : 'es'} left.`);
  if (v.lines.length) lines.push(`Recently: ${v.lines.slice(-5).join('; ')}`);
  return lines.join('\n');
}

function options(view: unknown, seat: SeatId): AiOption[] {
  const v = view as ClueWordsView;
  if (v.result) return [];
  if (v.phase === 'clue') {
    if (seat !== v.spymaster[v.turnTeam]) return [];
    return clueIdeas(v, v.turnTeam, Math.min(3, v.target[v.turnTeam] - v.found[v.turnTeam]))
      .slice(0, 12)
      .map((idea) => ({ label: `Clue “${idea.word}” — ${idea.count} word${idea.count === 1 ? '' : 's'}`, action: { type: 'clue', word: idea.word, count: idea.count } }));
  }
  if (v.phase === 'guessing') {
    if (v.teams[seat] !== v.turnTeam || seat === v.spymaster[v.turnTeam] || !v.clue) return [];
    const candidates = guessCandidates(v, v.clue.word);
    const out: AiOption[] = candidates.map((i) => ({ label: `Guess ${v.cards[i].word}`, action: { type: 'guess', card: i } }));
    out.push({ label: 'Stop guessing and pass the turn', action: { type: 'stop' } });
    return out;
  }
  return [];
}

export const clueWordsAi: AiGame = {
  describe,
  options,
  question: (view) => (view as ClueWordsView).phase === 'clue'
    ? 'Choose a clue: one word and how many of your side’s words it covers.'
    : 'Choose a word to reveal, or stop before a risky guess.',
  canTalk: () => false,
  modelDecides: (view) => options(view, (view as ClueWordsView).you ?? '').length > 0,
};
