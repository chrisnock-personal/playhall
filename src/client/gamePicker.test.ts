import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameInfo } from './useGames';
import {
  filterGames, fitsPlayerFilter, groupGames, highlightSegments, isGameLocked, type PlayerFilter,
  ALL_GAMES_ID, allGamesChoice, cameraNameOptions, pickerChoices,
} from './gamePicker';

function game(id: string, extra: Partial<GameInfo> = {}): GameInfo {
  return {
    id, name: id, description: `${id} description`, minPlayers: 2,
    seats: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    defaultConfig: {}, ...extra,
  };
}

const GAMES: GameInfo[] = [
  game('chess', { name: 'Chess', description: 'Two players, one board', category: 'Classic', tags: ['board', 'strategy'] }),
  game('hearts', { name: 'Hearts', description: 'Avoid the queen of spades', category: 'Cards', tags: ['cards'], minPlayers: 4, seats: [1, 2, 3, 4].map((n) => ({ id: String(n), label: `P${n}` })) }),
  game('ship', { name: 'Ship2Shore', description: 'A spy on the high seas', category: 'Story', tags: ['team'], minPlayers: 5, seats: [1, 2, 3, 4, 5, 6].map((n) => ({ id: String(n), label: `P${n}` })) }),
];

test('searches name, description, tags and category', () => {
  const names = (q: string) => filterGames(GAMES, q, 'all').map((g) => g.id);
  assert.deepEqual(names('chESS'), ['chess']);
  assert.deepEqual(names('queen'), ['hearts']);
  assert.deepEqual(names('strategy'), ['chess']);
  assert.deepEqual(names('story'), ['ship']);
  assert.deepEqual(names('   '), ['chess', 'hearts', 'ship']);
});

test('player-count chips select games that can seat that many', () => {
  const ids = (f: PlayerFilter) => GAMES.filter((g) => fitsPlayerFilter(g, f)).map((g) => g.id);
  assert.deepEqual(ids('two'), ['chess']);
  assert.deepEqual(ids('threeFour'), ['hearts']);
  assert.deepEqual(ids('fivePlus'), ['ship']);
  assert.deepEqual(filterGames(GAMES, 'chess', 'fivePlus'), []);
});

test('ladder mode locks games outside the open set', () => {
  assert.equal(isGameLocked(GAMES[0], null), false);
  assert.equal(isGameLocked(GAMES[0], new Set(['chess'])), false);
  assert.equal(isGameLocked(GAMES[0], new Set(['hearts'])), true);
});

test('grouping keeps source order and a fallback category', () => {
  assert.deepEqual(groupGames(GAMES).map((g) => g.category), ['Classic', 'Cards', 'Story']);
  assert.deepEqual(groupGames([game('misc')]).map((g) => g.category), ['Other']);
});

test('highlighting marks the matched part only', () => {
  assert.deepEqual(highlightSegments('Chess', 'ess'), [
    { text: 'Ch', hit: false }, { text: 'ess', hit: true },
  ]);
  assert.deepEqual(highlightSegments('Chess', 'zzz'), [{ text: 'Chess', hit: false }]);
  assert.deepEqual(highlightSegments('Chess', ''), [{ text: 'Chess', hit: false }]);
});

// Leaderboard game dropdown (#132)
test('the leaderboard opens on All games, pinned first', () => {
  assert.equal(ALL_GAMES_ID, 'all');
  const all = allGamesChoice('All games');
  const ids = pickerChoices(GAMES, '', 'all', all).map((g) => g.id);
  assert.deepEqual(ids, ['all', 'chess', 'hearts', 'ship']);
  assert.equal(all.name, 'All games');
});

test('All games stays pinned at the top and ignores the player-count chip', () => {
  const all = allGamesChoice('All games');
  assert.deepEqual(pickerChoices(GAMES, '', 'two', all).map((g) => g.id), ['all', 'chess']);
  assert.deepEqual(pickerChoices(GAMES, 'every', 'all', all).map((g) => g.id), ['all']);
  assert.deepEqual(pickerChoices(GAMES, 'chess', 'all', all).map((g) => g.id), ['chess']);
  assert.deepEqual(pickerChoices(GAMES, 'queen', 'all', all).map((g) => g.id), ['hearts']);
});

test('without a pinned choice the list is the New room list', () => {
  assert.deepEqual(pickerChoices(GAMES, '', 'all', null).map((g) => g.id), ['chess', 'hearts', 'ship']);
});

test('the camera-table name starts on Every game together, then each name with its count', () => {
  const opts = cameraNameOptions([{ key: 'bingo', name: 'Bingo', games: 3 }, { key: 'quiz', name: 'Quiz', games: 1 }]);
  assert.deepEqual(opts[0], { value: '', label: 'Every game together' });
  assert.deepEqual(opts.slice(1), [{ value: 'bingo', label: 'Bingo (3)' }, { value: 'quiz', label: 'Quiz (1)' }]);
});
