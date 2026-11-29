// What Am I? for AI players (#103): the asker gets numbered questions and
// guesses from words it can legitimately work out; responders answer from the
// asker's word, which they can see. Table talk stays off so no word leaks.

import type { AiGame, AiOption } from '../ai';
import type { SeatId } from '../game';
import type { WhatAmIView } from './whatami';
import { CANDIDATES, inferredWord } from './whatami.bot';

function describe(view: unknown, seat: SeatId, names: Record<SeatId, string>): string {
  const v = view as WhatAmIView;
  const n = (p: SeatId) => (p === seat ? 'you' : names[p] ?? p);
  const lines = [
    `You are ${names[seat] ?? seat}, playing What Am I? Round ${v.round} of ${v.order.length}.`,
    `The player with the hidden word is ${v.guesser ? n(v.guesser) : 'nobody'}.`,
  ];
  if (seat === v.guesser) {
    lines.push('Your word is hidden from you. Everyone else can see it.', `Questions asked this turn: ${v.roundQuestions}.`);
    const hint = inferredWord(v);
    if (hint) lines.push(`Everyone answered yes to your last question, so you can guess ${hint}.`);
  } else {
    lines.push(`Their word is ${v.words[v.guesser!] ?? 'unknown'}. Answer truthfully: yes, no or maybe.`);
  }
  if (v.question) lines.push(`The question is: ${v.question}`);
  if (v.phase === 'answers') {
    lines.push(`Answers so far: ${v.order.filter((p) => p !== v.guesser).map((p) => `${n(p)}: ${v.answers[p] ?? 'waiting'}`).join(', ')}.`);
  }
  if (v.log.length) lines.push(`Recently: ${v.log.slice(-6).join('; ')}`);
  return lines.join('\n');
}

function options(view: unknown, seat: SeatId): AiOption[] {
  const v = view as WhatAmIView;
  if (v.result || !v.due.includes(seat)) return [];
  if (v.phase === 'answers') return (['yes', 'no', 'maybe'] as const).map((answer) => ({ label: `Answer ${answer}`, action: { type: 'answer', answer } }));
  if (seat !== v.guesser) return [];
  const out: AiOption[] = [];
  if (v.roundQuestions && !v.guessed) {
    const word = inferredWord(v);
    if (word) out.push({ label: `Guess ${word}`, action: { type: 'guess', word } });
  }
  for (let i = 0; i < 6; i++) {
    const word = CANDIDATES[(v.roundQuestions + i) % CANDIDATES.length];
    out.push({ label: `Ask “Is it ${word.toLowerCase()}?”`, action: { type: 'question', text: `Is it ${word.toLowerCase()}?` } });
  }
  return out;
}

export const whatAmIAi: AiGame = {
  describe,
  options,
  question: (view) => (view as WhatAmIView).phase === 'answers'
    ? 'Answer the question truthfully for the hidden word you can see.'
    : 'Ask a short yes/no question, or guess the hidden word if you know it.',
  canTalk: () => false,
  modelDecides: (view) => options(view, (view as WhatAmIView).you ?? '').length > 0,
};
