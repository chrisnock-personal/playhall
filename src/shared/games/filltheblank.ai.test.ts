// Fill the Blank AI players (#104): the prompt is written from one seat's view,
// with numbered options and no other hand or anonymous author revealed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillBlankAi } from './filltheblank.ai';
import { fillTheBlank, type FillBlankState, type FillBlankView } from './filltheblank';

const names = { amber: 'Sam', teal: 'Alex', violet: 'Vic', rose: 'Priya' };
const ctx = { seats: ['amber', 'teal', 'violet', 'rose'], random: Math.random, names };
const start = (): FillBlankState => fillTheBlank.create(fillTheBlank.parseConfig({ players: 4 }), 0, ctx) as FillBlankState;
const view = (s: FillBlankState, seat: string) => fillTheBlank.view(s, 0, seat) as FillBlankView;

test('a player gets its own hand as numbered options, and nothing else', () => {
  const s = start();
  const v = view(s, 'teal');
  const opts = fillBlankAi.options(v, 'teal', names);
  assert.equal(opts.length, 5);
  assert.deepEqual(opts.map((o) => o.label), v.hand!.map((c, i) => `Play card ${i + 1}: ${c}`));
  assert.deepEqual(opts[2].action, { type: 'play', card: 2 });
  const text = fillBlankAi.describe(v, 'teal', names);
  assert.match(text, /Your five cards:/);
  assert.ok(s.order.filter((p) => p !== 'teal').every((p) => s.hands[p].every((c) => !text.includes(c))), 'other hands are hidden');
  assert.equal(fillBlankAi.options(v, 'amber', names).length, 0, 'the judge has no card options');
});

test('the judge sees labelled answers but no authors', () => {
  const s = start();
  const judged: FillBlankState = {
    ...s, phase: 'judge', plays: [{ by: 'teal', text: 'a rubber chicken' }, { by: 'violet', text: 'a tiny hat' }],
  };
  const v = view(judged, 'amber');
  const opts = fillBlankAi.options(v, 'amber', names);
  assert.deepEqual(opts.map((o) => o.label), ['Pick answer A: a rubber chicken', 'Pick answer B: a tiny hat']);
  assert.deepEqual(opts[1].action, { type: 'pick', play: 1 });
  const description = fillBlankAi.describe(v, 'amber', names);
  assert.ok(!/Alex (slipped|wrote)/.test(description), 'authors stay anonymous');
  assert.match(fillBlankAi.question(v), /funniest/);
  assert.equal(fillBlankAi.canTalk(v, 'amber'), false);
});
