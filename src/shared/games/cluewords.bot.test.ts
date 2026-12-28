// Clue Words bots (#102): clue-givers offer safe one-word clues, guessers pick
// from the board without being told the key, and a whole game plays through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clueWordsBot, clueIdeas, guessCandidates } from './cluewords.bot';
import { clueWords, type ClueWordsState, type ClueWordsView } from './cluewords';

const seats = ['amber', 'teal', 'violet', 'rose'];
const ctx = { seats, random: Math.random, names: { amber: 'Sam', teal: 'Alex', violet: 'Vic', rose: 'Priya' } };
const start = (): ClueWordsState => clueWords.create({ ...clueWords.defaultConfig }, 0, ctx) as ClueWordsState;
const view = (s: ClueWordsState, seat: string) => clueWords.view(s, 0, seat) as ClueWordsView;
const act = (s: ClueWordsState, seat: string, action: unknown): ClueWordsState => {
  const r = clueWords.act(s, seat, action, 0, ctx);
  assert.ok('state' in r, `refused: ${'error' in r ? r.error : ''}`);
  return r.state;
};

test('the clue-giver offers only clean clues for its own team', () => {
  const s = start();
  const v = view(s, 'amber');
  const ideas = clueIdeas(v, 0, 2);
  assert.ok(ideas.length, 'at least one clue');
  for (const idea of ideas) {
    assert.match(idea.word, /^[A-Z]+$/);
    assert.ok(!v.cards.some((c) => c.word === idea.word), 'the clue is not on the board');
    assert.ok(idea.cards.length >= 1 && idea.cards.length <= 2);
    assert.ok(idea.cards.every((i) => v.cards[i].kind === 0), 'every word the clue covers is ours');
    const candidates = guessCandidates(v, idea.word);
    assert.ok(idea.cards.every((i) => candidates.includes(i)), 'the guesser reads the same group');
    assert.ok(candidates.every((i) => v.cards[i].kind === 0), 'no opposing or spy words in that group');
  }
});

test('no clue sends the guesser to another team word, over many seeded deals', () => {
  // Compound clues were checked only for the clue's own words, so a neutral or opposing board word
  // inside a compound (e.g. WIND in STORMWINDOW) could be offered. Seeded so the failure is repeatable.
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const local = { ...ctx, random };
  for (let n = 0; n < 400; n++) {
    const s = clueWords.create({ ...clueWords.defaultConfig }, 0, local) as ClueWordsState;
    const v = view(s, 'amber');
    for (const idea of clueIdeas(v, 0, 2)) {
      const bad = guessCandidates(v, idea.word).filter((i) => v.cards[i].kind !== 0);
      assert.deepEqual(bad, [], `clue ${idea.word} would point the guesser at another team's word`);
    }
  }
});

test('the bot gives a legal clue and its guesser follows it', () => {
  let s = start();
  const clue = clueWordsBot(view(s, 'amber'), 'amber', () => 0.1) as { type: string; word: string; count: number };
  assert.equal(clue.type, 'clue');
  assert.ok(clue.count >= 1 && clue.count <= 2);
  s = act(s, 'amber', clue);
  const guesser = s.clue!.left > 1 ? 'violet' : null;
  assert.ok(guesser, 'there is a guess to make');
  const guess = clueWordsBot(view(s, guesser!), guesser!, () => 0.1) as { type: string; card: number };
  assert.equal(guess.type, 'guess');
  assert.ok(!view(s, guesser!).cards[guess.card].revealed);
  const next = act(s, guesser!, guess);
  assert.equal(next.cards[guess.card].kind, 0, 'the guess followed a clue for our own words');
});

test('guessers stop rather than spend the bonus guess or guess without a clue', () => {
  let s = start();
  s = act(s, 'amber', { type: 'clue', word: 'ANIMAL', count: 1 });
  const last = { ...s, clue: { ...s.clue!, left: 1 } };
  assert.deepEqual(clueWordsBot(view(last, 'violet'), 'violet', Math.random), { type: 'stop' });
  assert.equal(clueWordsBot(view(s, 'teal'), 'teal', Math.random), null, 'the other team waits');
  assert.equal(clueWordsBot({ ...view(s, 'amber'), clue: null }, 'amber', Math.random), null, 'no clue yet');
});

test('bot-only Clue Words finishes with every move accepted', () => {
  const random = (() => { let seed = 7; return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; })();
  const local = { ...ctx, random };
  let s = clueWords.create({ ...clueWords.defaultConfig }, 0, local) as ClueWordsState;
  for (let i = 0; i < 200 && !s.result; i++) {
    const seat = clueWords.turn!(s)[0];
    const action = clueWordsBot(clueWords.view(s, 0, seat), seat, random);
    assert.ok(action, `no move for ${seat}`);
    s = act(s, seat, action);
  }
  assert.ok(s.result, 'the game ended');
});
