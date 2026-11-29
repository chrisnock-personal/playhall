import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameContext } from '../game';
import { clueWords, CUSTOM_MAX, PAIRS, SEATS, TEAM_NAMES, targetOf, wordsFor, type CardKind, type ClueWordsConfig, type ClueWordsState, type ClueWordsView } from './cluewords';

function seeded(seed: number) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

const config = (over: Partial<ClueWordsConfig> = {}): ClueWordsConfig => ({ ...clueWords.defaultConfig, ...over });
const context = (): GameContext => ({ seats: [...SEATS], random: seeded(7) });

function apply(s: ClueWordsState, seat: string, action: unknown, ctx: GameContext): ClueWordsState {
  const r = clueWords.act(s, seat, action, 0, ctx);
  if ('error' in r) throw new Error(r.error);
  return r.state;
}

const board = (s: ClueWordsState, kinds: CardKind[]): ClueWordsState => ({
  ...s, cards: s.cards.map((c, i) => ({ ...c, kind: kinds[i] })),
});

const viewOf = (s: ClueWordsState, viewer: string | null) => clueWords.view(s, 0, viewer) as ClueWordsView;

test('four seats in two teams, with a 25-word board and one spy', () => {
  assert.deepEqual(clueWords.seats.map((s) => s.id), SEATS);
  assert.deepEqual(PAIRS, [['amber', 'violet'], ['teal', 'rose']]);
  assert.deepEqual(clueWords.seats.map((s) => s.label), ['Amber (Sun)', 'Teal (Moon)', 'Violet (Sun)', 'Rose (Moon)']);
  const s = clueWords.create(clueWords.defaultConfig, 0, context());
  assert.equal(s.cards.length, 25);
  assert.equal(new Set(s.cards.map((c) => c.word)).size, 25);
  assert.equal(s.cards.filter((c) => c.kind === 0).length, 9);
  assert.equal(s.cards.filter((c) => c.kind === 1).length, 8);
  assert.equal(s.cards.filter((c) => c.kind === 'neutral').length, 7);
  assert.equal(s.cards.filter((c) => c.kind === 'assassin').length, 1);
  assert.deepEqual(s.spymaster, { 0: 'amber', 1: 'teal' });
  assert.equal(s.turnTeam, 0);
  assert.deepEqual(clueWords.turn!(s), ['amber']);
  assert.equal(clueWords.result(s), null);
  assert.deepEqual(clueWords.seats.map((s) => s.label.length > 0), [true, true, true, true]);
  assert.match(clueWords.describeConfig(clueWords.defaultConfig), /5×5/);
});

test('host settings: own words are tidied, capped and described', () => {
  assert.deepEqual(clueWords.parseConfig({ custom: ' cat, dog\ncat ;  bad-word!\nANCHOR' }).custom, ['CAT', 'DOG', 'ANCHOR']);
  assert.deepEqual(clueWords.parseConfig({ custom: ['bicycle', 'BICYCLE', 'snow white'] }).custom, ['BICYCLE', 'SNOW WHITE']);
  assert.deepEqual(clueWords.parseConfig({}).custom, []);
  assert.deepEqual(clueWords.parseConfig(null).custom, []);
  assert.equal(clueWords.configError!({ custom: '! ?' }), 'Use words of 2-24 letters, one per line or separated by commas');
  assert.equal(clueWords.configError!({ custom: 'x'.repeat(2001) }), 'Keep your own words to 2,000 characters');
  assert.equal(clueWords.configError!({ custom: '' }), null);
  assert.equal(clueWords.describeConfig(config()), 'Family words · 5×5 board');
  assert.match(clueWords.describeConfig(config({ custom: ['TACO'] })), /\+ own words/);
  const many = Array.from({ length: CUSTOM_MAX + 10 }, (_, i) => `W${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + i % 26)}`);
  assert.equal(clueWords.parseConfig({ custom: many.join(',') }).custom.length, CUSTOM_MAX, 'no more than 60 own words are kept');
});

test('own words join the deck without duplicates; no settings means the original deck', () => {
  const built = wordsFor(config());
  assert.equal(built.length, 101);
  assert.equal(built[0], 'ANCHOR');
  assert.equal(built.at(-1), 'ZEBRA');
  const merged = wordsFor(clueWords.parseConfig({ custom: ['anchor', 'CAT', 'cat', 'SNOW WHITE'] }));
  assert.deepEqual(merged.slice(0, built.length), built, 'built-in words keep their order');
  assert.deepEqual(merged.slice(built.length), ['CAT', 'SNOW WHITE']);

  const ctx = { seats: [...SEATS], random: () => 0 } as GameContext;
  // Draw the last card (CAT) first, then leave the rest of the deck alone.
  const customCtx = (): GameContext => {
    let draws = 0;
    return { seats: [...SEATS], random: () => draws++ === 0 ? 0 : 0.999999 };
  };
  const s = clueWords.create(config({ custom: ['CAT'] }), 0, customCtx());
  assert.deepEqual(s.config, { custom: ['CAT'], picture: false });
  assert.ok(s.cards.every((c) => wordsFor(s.config).includes(c.word)));
  assert.ok(s.cards.some((c) => c.word === 'CAT'), 'a host word can land on the board');
  assert.deepEqual(
    clueWords.create(config(), 0, ctx).cards.map((c) => c.word),
    clueWords.create(config({ custom: [] }), 0, ctx).cards.map((c) => c.word),
    'the default board is unchanged',
  );
  const frames = clueWords.replay!(s);
  assert.deepEqual(frames[0], clueWords.view(clueWords.create(s.config, 0, customCtx()), 0, null), 'replays use the same own words');
});

test('only the clue-giver may give a one-word clue with a valid number', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  assert.ok('error' in clueWords.act(s, 'violet', { type: 'clue', word: 'BOAT', count: 1 }, 0, ctx));
  assert.ok('error' in clueWords.act(s, 'amber', { type: 'clue', word: 'two words', count: 1 }, 0, ctx));
  assert.ok('error' in clueWords.act(s, 'amber', { type: 'clue', word: 'BOAT', count: 10 }, 0, ctx));
  assert.ok('error' in clueWords.act(s, 'amber', { type: 'clue', word: 'BOAT', count: 0 }, 0, ctx));
  s = apply(s, 'amber', { type: 'clue', word: 'boat', count: 2 }, ctx);
  assert.deepEqual(s.clue, { by: 0, word: 'BOAT', count: 2, left: 3 });
  assert.deepEqual(clueWords.turn!(s), ['violet']);
  assert.ok('error' in clueWords.act(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, 0, ctx));
});

test('guessers use their allowance, and a miss or stop passes the turn', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const own = s.cards.findIndex((c) => c.kind === 0);
  const enemy = s.cards.findIndex((c) => c.kind === 1);
  const neutral = s.cards.findIndex((c) => c.kind === 'neutral');
  s = board(s, s.cards.map((_, i) => i === own ? 0 : i === enemy ? 1 : 'neutral'));
  s = apply(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  assert.ok('error' in clueWords.act(s, 'amber', { type: 'guess', card: enemy }, 0, ctx), 'the clue-giver does not guess');

  s = apply(s, 'violet', { type: 'guess', card: own }, ctx);
  assert.equal(s.found[0], 1);
  assert.equal(s.clue!.left, 1);
  assert.equal(s.turnTeam, 0, 'correct guesses keep the turn');
  assert.ok(s.cards[own].revealed);
  assert.ok('error' in clueWords.act(s, 'violet', { type: 'guess', card: own }, 0, ctx), 'no second guess of a revealed word');
  s = apply(s, 'violet', { type: 'stop' }, ctx);
  assert.equal(s.turnTeam, 1);
  assert.equal(s.clue, null);

  s = apply(s, 'teal', { type: 'clue', word: 'NIGHT', count: 1 }, ctx);
  s = apply(s, 'rose', { type: 'guess', card: neutral }, ctx);
  assert.equal(s.turnTeam, 0, 'a neutral word ends the turn');
  assert.equal(s.clue, null);

  s = apply(s, 'amber', { type: 'clue', word: 'SUMMER', count: 2 }, ctx);
  s = apply(s, 'violet', { type: 'guess', card: enemy }, ctx);
  assert.equal(s.turnTeam, 1, 'the other side’s word ends the turn');
  assert.equal(s.found[1], 0, 'and does not score for the guesser');
});

test('a wrong number of guesses ends the turn after the allowance', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const own = s.cards.map((c, i) => c.kind === 0 ? i : -1).filter((i) => i >= 0);
  s = apply(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  s = apply(s, 'violet', { type: 'guess', card: own[0] }, ctx);
  assert.equal(s.turnTeam, 0, 'one more guess remains');
  s = apply(s, 'violet', { type: 'guess', card: own[1] }, ctx);
  assert.equal(s.turnTeam, 1, 'the last allowed guess ends the turn');
  assert.equal(s.clue, null);
});

test('finding every word wins as a team, and the spy loses instantly', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const own = s.cards.map((c, i) => c.kind === 0 ? i : -1).filter((i) => i >= 0);
  s = apply(s, 'amber', { type: 'clue', word: 'SUNSHINE', count: own.length }, ctx);
  for (const card of own) s = apply(s, 'violet', { type: 'guess', card }, ctx);
  assert.deepEqual(s.result, {
    winner: null, placings: [['amber', 'violet'], ['teal', 'rose']],
    reason: 'finding every word on their side', teamWin: true,
  });
  assert.equal(TEAM_NAMES[0], 'Sun');
  assert.ok('error' in clueWords.act(s, 'teal', { type: 'clue', word: 'NIGHT', count: 1 }, 0, ctx), 'the game is over');

  let lost = clueWords.create(config(), 0, ctx);
  const spy = lost.cards.findIndex((c) => c.kind === 'assassin');
  lost = apply(lost, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  lost = apply(lost, 'violet', { type: 'guess', card: spy }, ctx);
  assert.deepEqual(lost.result, {
    winner: null, placings: [['teal', 'rose'], ['amber', 'violet']],
    reason: 'the other side revealing the spy', teamWin: true,
  });
});

test('only clue-givers and watchers see the key; revealed words show their side', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const own = s.cards.findIndex((c) => c.kind === 0);
  assert.ok(viewOf(s, 'violet').cards.every((c) => c.kind === null), 'a guesser sees no colours');
  assert.ok(!JSON.stringify(viewOf(s, 'violet')).includes('assassin'), 'the spy is hidden');
  assert.ok(viewOf(s, 'amber').cards.every((c) => c.kind !== null), 'a clue-giver sees the key');
  assert.ok(viewOf(s, null).cards.every((c) => c.kind !== null), 'a watcher sees the key');
  assert.equal(viewOf(s, null).you, null);
  assert.deepEqual(viewOf(s, 'amber').spymaster, s.spymaster);

  s = apply(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  s = apply(s, 'violet', { type: 'guess', card: own }, ctx);
  assert.equal(viewOf(s, 'violet').cards[own].kind, 0, 'a revealed word shows what it was');
  assert.equal(viewOf(s, 'teal').cards[own].kind, 0, 'the other team sees it too');
  assert.equal(viewOf(s, 'violet').phase, 'guessing');
  assert.deepEqual(viewOf(s, 'rose').clue, { by: 0, word: 'BOAT', count: 1, left: 1 });
  assert.equal(viewOf(s, 'teal').target[1], targetOf(1));
});

test('each side has a team chat; its clue-giver can read but not write', () => {
  const s = clueWords.create(config(), 0, context());
  assert.deepEqual(clueWords.teamChat!(s, 'amber'), { channel: 'team-0', label: 'Sun team', readOnly: true });
  assert.deepEqual(clueWords.teamChat!(s, 'violet'), { channel: 'team-0', label: 'Sun team' });
  assert.deepEqual(clueWords.teamChat!(s, 'teal'), { channel: 'team-1', label: 'Moon team', readOnly: true });
  assert.deepEqual(clueWords.teamChat!(s, 'rose'), { channel: 'team-1', label: 'Moon team' });
  assert.equal(clueWords.teamChat!(s, null), null);
});

test('a clue can’t be a word still hidden on the board', () => {
  const ctx = context();
  const s = clueWords.create(config(), 0, ctx);
  const r = clueWords.act(s, 'amber', { type: 'clue', word: s.cards[3].word.toLowerCase(), count: 1 }, 0, ctx);
  assert.ok('error' in r && /on the board/.test(r.error));
});

test('a move timer passes the turn, and only the side to move can time out', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const before = clueWords.timeout!(s, 'teal', 0, ctx);
  assert.equal(before, s, 'the Moon clue-giver is not due');
  s = clueWords.timeout!(s, 'amber', 0, ctx);
  assert.equal(s.turnTeam, 1);
  assert.equal(s.clue, null);
  s = apply(s, 'teal', { type: 'clue', word: 'NIGHT', count: 1 }, ctx);
  s = clueWords.timeout!(s, 'rose', 0, ctx);
  assert.equal(s.turnTeam, 0);
  assert.equal(s.clue, null);
});

test('replays show the watcher’s view after each clue, guess and timeout', () => {
  const ctx = context();
  let s = clueWords.create(config(), 0, ctx);
  const own = s.cards.findIndex((c) => c.kind === 0);
  s = apply(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  s = apply(s, 'violet', { type: 'guess', card: own }, ctx);
  s = clueWords.timeout!(s, 'violet', 0, ctx);
  s = apply(s, 'teal', { type: 'clue', word: 'NIGHT', count: 1 }, ctx);
  s = apply(s, 'rose', { type: 'stop' }, ctx);
  const frames = clueWords.replay!(s);
  assert.equal(frames.length, s.history!.steps.length + 1);
  assert.deepEqual(frames[0], clueWords.view(clueWords.create(config(), 0, context()), 0, null), 'the same starting board');
  assert.deepEqual(frames.at(-1), clueWords.view(s, 0, null));
  assert.deepEqual(clueWords.replay!({ ...s, history: undefined }), [], 'older saves have no replay');
});

test('picture mode is opt-in, remembered in replays, and keeps words for bots', () => {
  assert.deepEqual(clueWords.parseConfig({}), { custom: [], picture: false });
  assert.deepEqual(clueWords.parseConfig({ picture: true }), { custom: [], picture: true });
  assert.deepEqual(clueWords.parseConfig({ picture: 'yes' }), { custom: [], picture: false }, 'only a real opt-in switches it on');
  assert.equal(clueWords.describeConfig(config({ picture: true })), 'Picture · 5×5 board');
  const ctx = context();
  const s = clueWords.create(config({ picture: true, custom: ['CAT'] }), 0, ctx);
  assert.equal(viewOf(s, 'violet').picture, true);
  assert.equal(viewOf(s, null).picture, true, 'watchers see pictures too');
  assert.equal(viewOf(clueWords.create(config(), 0, ctx), 'violet').picture, false, 'the default stays a word board');
  assert.ok(viewOf(s, 'violet').cards.every((c) => c.word.length > 0), 'the text labels stay in the view for the bots');
  assert.equal((clueWords.replay!(s)[0] as ClueWordsView).picture, true, 'replays remember picture mode');
  const next = apply(s, 'amber', { type: 'clue', word: 'BOAT', count: 1 }, ctx);
  assert.equal(viewOf(next, 'amber').picture, true, 'the mode survives a move');
});
