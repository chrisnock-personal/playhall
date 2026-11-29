// Clue Words AI players (#102): the clue-giver gets safe clue options from the
// key; guessers get words and a stop, never the hidden kinds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clueWordsAi } from './cluewords.ai';
import { clueWords, type ClueWordsState, type ClueWordsView } from './cluewords';

const names = { amber: 'Sam', teal: 'Alex', violet: 'Vic', rose: 'Priya' };
const ctx = { seats: ['amber', 'teal', 'violet', 'rose'], random: Math.random, names };
const start = (): ClueWordsState => clueWords.create({ ...clueWords.defaultConfig }, 0, ctx) as ClueWordsState;
const view = (s: ClueWordsState, seat: string) => clueWords.view(s, 0, seat) as ClueWordsView;

test('the clue-giver gets numbered safe clues from its own key', () => {
  const v = view(start(), 'amber');
  const opts = clueWordsAi.options(v, 'amber', names);
  assert.ok(opts.length > 0);
  for (const o of opts) {
    const action = o.action as { type: string; word: string; count: number };
    assert.equal(action.type, 'clue');
    assert.ok(!v.cards.some((c) => c.word === action.word), 'the clue is not a board word');
    assert.match(o.label, /Clue/);
  }
  assert.equal(clueWordsAi.options(v, 'violet', names).length, 0, 'guessers don’t choose clues');
  assert.match(clueWordsAi.describe(v, 'amber', names), /You can see the key/);
});

test('a guesser sees words, not kinds, and can stop', () => {
  let s = start();
  const action = clueWordsAi.options(view(s, 'amber'), 'amber', names)[0].action as { word: string; count: number };
  s = { ...s, clue: { by: 0, word: action.word, count: action.count, left: action.count + 1 } };
  const v = view(s, 'violet');
  const opts = clueWordsAi.options(v, 'violet', names);
  assert.ok(opts.length > 1);
  assert.deepEqual(opts[opts.length - 1].action, { type: 'stop' });
  assert.ok(opts.slice(0, -1).every((o) => (o.action as { type: string }).type === 'guess'));
  assert.ok(v.cards.every((c) => c.kind === null), 'the key is hidden from guessers');
  assert.ok(!clueWordsAi.describe(v, 'violet', names).includes('= neutral'));
  assert.equal(clueWordsAi.canTalk(v, 'violet'), false);
});
