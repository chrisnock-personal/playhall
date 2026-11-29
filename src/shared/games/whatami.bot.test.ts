// What Am I? bots (#103): responders tell the truth from the asker's word,
// askers ask short questions and guess when all the answers agree, and a
// whole table of bots reaches an end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion, inferredWord, whatAmIBot } from './whatami.bot';
import { whatAmI, type WhatAmIState, type WhatAmIView } from './whatami';

const ctx = { seats: ['amber', 'teal', 'violet'], random: Math.random, names: { amber: 'Sam', teal: 'Alex', violet: 'Vic' } };
const start = (): WhatAmIState => whatAmI.create(whatAmI.parseConfig({ players: 3, category: 'animals' }), 0, ctx) as WhatAmIState;
const view = (s: WhatAmIState, seat: string) => whatAmI.view(s, 0, seat) as WhatAmIView;
const act = (s: WhatAmIState, seat: string, action: unknown): WhatAmIState => {
  const r = whatAmI.act(s, seat, action, 0, ctx);
  assert.ok('state' in r, `refused: ${'error' in r ? r.error : ''}`);
  return r.state;
};

test('responders answer accurately for the word they can see', () => {
  assert.equal(answerQuestion('Is it an animal?', 'DOLPHIN'), 'yes');
  assert.equal(answerQuestion('Is it an animal?', 'PIZZA'), 'no');
  assert.equal(answerQuestion('Is it food?', 'PANCAKE'), 'yes');
  assert.equal(answerQuestion('Is it a person or a job?', 'TEACHER'), 'yes');
  assert.equal(answerQuestion('Is it ELEPHANT?', 'ELEPHANT'), 'yes');
  assert.equal(answerQuestion('Is it an elephant?', 'KANGAROO'), 'no');
  assert.equal(answerQuestion('What colour is it?', 'OWL'), 'maybe');
});

test('the asker asks a question and responders answer from their own view', () => {
  let s = start();
  const ask = whatAmIBot(view(s, 'amber'), 'amber', Math.random) as { type: string; text: string };
  assert.equal(ask.type, 'question');
  assert.match(ask.text, /^Is it [a-z ]+\?$/);
  assert.ok(ask.text.length <= 40);
  s = act(s, 'amber', ask);
  const responder = whatAmIBot(view(s, 'teal'), 'teal', Math.random) as { type: string; answer: string };
  assert.equal(responder.type, 'answer');
  assert.match(responder.answer, /^(yes|no|maybe)$/);
  s = act(s, 'teal', responder);
  assert.equal(whatAmIBot(view(s, 'amber'), 'amber', Math.random), null, 'wait for all the answers');
  s = act(s, 'violet', whatAmIBot(view(s, 'violet'), 'violet', Math.random));
  assert.equal(view(s, 'amber').phase, 'question', 'the turn comes back to the asker');
});

test('the asker guesses once everyone answered yes', () => {
  let s = start();
  const word = s.words.amber;
  s = act(s, 'amber', { type: 'question', text: `Is it ${word.toLowerCase()}?` });
  s = act(s, 'teal', { type: 'answer', answer: 'yes' });
  s = act(s, 'violet', { type: 'answer', answer: 'yes' });
  assert.equal(inferredWord(view(s, 'amber')), word);
  assert.deepEqual(whatAmIBot(view(s, 'amber'), 'amber', Math.random), { type: 'guess', word });
  const next = act(s, 'amber', whatAmIBot(view(s, 'amber'), 'amber', Math.random));
  assert.equal(next.round, 2, 'a correct guess moves to the next player');
});

test('bots in every seat finish a game with every move accepted', () => {
  const random = (() => { let seed = 41; return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; })();
  const local = { ...ctx, random };
  let s = whatAmI.create(whatAmI.parseConfig({ players: 3, category: 'mixed' }), 0, local) as WhatAmIState;
  for (let i = 0; i < 10_000 && !s.result; i++) {
    const seat = whatAmI.turn!(s)[0];
    const action = whatAmIBot(whatAmI.view(s, 0, seat), seat, random);
    assert.ok(action, `no move for ${seat}`);
    s = act(s, seat, action);
  }
  assert.ok(s.result, 'the game ended');
  assert.ok(Object.keys(s.correct).length > 0, 'someone guessed their word');
});
