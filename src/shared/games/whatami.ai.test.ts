// What Am I? AI players (#103): the asker gets questions (and a guess when
// it can be worked out), responders get yes/no/maybe, and no hidden word is
// offered to the player who owns it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatAmIAi } from './whatami.ai';
import { whatAmI, type WhatAmIState, type WhatAmIView } from './whatami';

const names = { amber: 'Sam', teal: 'Alex', violet: 'Vic' };
const ctx = { seats: ['amber', 'teal', 'violet'], random: Math.random, names };
const start = (): WhatAmIState => whatAmI.create(whatAmI.parseConfig({ players: 3, category: 'animals' }), 0, ctx) as WhatAmIState;
const view = (s: WhatAmIState, seat: string) => whatAmI.view(s, 0, seat) as WhatAmIView;

test('responders get the three answers and can see the hidden word', () => {
  const s = start();
  const asked = whatAmI.act(s, 'amber', { type: 'question', text: 'Is it an animal?' }, 0, ctx);
  assert.ok('state' in asked);
  const v = view(asked.state as WhatAmIState, 'teal');
  const opts = whatAmIAi.options(v, 'teal', names);
  assert.deepEqual(opts.map((o) => o.label), ['Answer yes', 'Answer no', 'Answer maybe']);
  assert.deepEqual(opts[1].action, { type: 'answer', answer: 'no' });
  assert.match(whatAmIAi.describe(v, 'teal', names), new RegExp(`Their word is ${s.words.amber}`));
  assert.equal(whatAmIAi.canTalk(v, 'teal'), false);
});

test('the asker gets question options, never its own word, and a guess when warranted', () => {
  let s = start();
  const asker = view(s, 'amber');
  assert.equal(asker.words.amber, null);
  const opts = whatAmIAi.options(asker, 'amber', names);
  assert.ok(opts.length >= 6);
  assert.ok(opts.every((o) => (o.action as { type: string }).type === 'question'));
  assert.ok(!whatAmIAi.describe(asker, 'amber', names).includes(`Your word is ${s.words.amber}`));

  const act = (state: WhatAmIState, seat: string, action: unknown): WhatAmIState => {
    const r = whatAmI.act(state, seat, action, 0, ctx);
    assert.ok('state' in r, `refused: ${'error' in r ? r.error : ''}`);
    return r.state;
  };
  const word = s.words.amber;
  s = act(s, 'amber', { type: 'question', text: `Is it ${word.toLowerCase()}?` });
  s = act(s, 'teal', { type: 'answer', answer: 'yes' });
  s = act(s, 'violet', { type: 'answer', answer: 'yes' });
  const ready = whatAmIAi.options(view(s, 'amber'), 'amber', names);
  assert.deepEqual(ready[0], { label: `Guess ${word}`, action: { type: 'guess', word } });
});
