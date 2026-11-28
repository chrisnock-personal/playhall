// Fill the Blank for AI players (#104): the model sees the question, its own
// cards or the anonymous read-out, and picks from numbered options. It never
// sees another seat's hand or which anonymous answer belongs to whom. The rule
// bot takes over if the model is slow or answers with an invalid option.

import type { AiGame, AiOption } from '../ai';
import type { SeatId } from '../game';
import type { FillBlankView } from './filltheblank';

function describe(view: unknown, seat: SeatId, names: Record<SeatId, string>): string {
  const v = view as FillBlankView;
  const n = (p: SeatId) => (p === seat ? 'you' : names[p] ?? p);
  const lines = [
    `You are ${names[seat] ?? seat}, playing Fill the Blank. Round ${v.round} of ${v.rounds}.`,
    `The question is: ${v.question}`,
    `The judge this round is ${v.judge ? n(v.judge) : 'nobody'}.`,
    `Scores: ${v.order.map((p) => `${n(p)} ${v.points[p] ?? 0}`).join(', ')}.`,
  ];
  if (v.phase === 'play' && v.hand) lines.push(`Your five cards: ${v.hand.map((c, i) => `${i + 1}. ${c}`).join('; ')}.`);
  if (v.played) lines.push(`You slipped in: ${v.played}.`);
  if (v.plays.length) lines.push(`The answers, in the order read out: ${v.plays.map((p) => `${p.label}. ${p.text}`).join('; ')}. Nobody has said who wrote which one.`);
  return lines.join('\n');
}

function options(view: unknown, seat: SeatId): AiOption[] {
  const v = view as FillBlankView;
  if (v.result || !v.due.includes(seat)) return [];
  if (v.phase === 'play') return (v.hand ?? []).map((card, index): AiOption => ({ label: `Play card ${index + 1}: ${card}`, action: { type: 'play', card: index } }));
  if (v.phase === 'judge') return v.plays.map((play, index): AiOption => ({ label: `Pick answer ${play.label}: ${play.text}`, action: { type: 'pick', play: index } }));
  return [];
}

export const fillBlankAi: AiGame = {
  describe,
  options,
  question: (view) => (view as FillBlankView).phase === 'judge'
    ? 'Which answer is the funniest fit for the question? Pick one.'
    : 'Which of your cards fits the question best? Play one.',
  // No table talk during a round: an answer would give away the card the
  // judge is about to read out anonymously.
  canTalk: () => false,
};
