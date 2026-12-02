import type { GameInfo } from './useGames';

/** Player-count chips in the New room game picker (#129). */
export type PlayerFilter = 'all' | 'two' | 'threeFour' | 'fivePlus';

export const PLAYER_FILTERS: { id: PlayerFilter; label: string }[] = [
  { id: 'all', label: 'Any' },
  { id: 'two', label: '2 players' },
  { id: 'threeFour', label: '3–4 players' },
  { id: 'fivePlus', label: '5+ players' },
];

/** A game fits a chip if it can be played with a group of that size. */
export function fitsPlayerFilter(g: GameInfo, filter: PlayerFilter): boolean {
  const min = g.minPlayers ?? g.seats.length;
  const max = g.seats.length;
  if (filter === 'two') return min <= 2 && max >= 2;
  if (filter === 'threeFour') return min <= 4 && max >= 3;
  if (filter === 'fivePlus') return max >= 5;
  return true;
}

/** Search by name, description, tags and category, case-insensitively. */
export function matchesQuery(g: GameInfo, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [g.name, g.description, ...(g.tags ?? []), g.category ?? '']
    .some((field) => field.toLowerCase().includes(q));
}

export function filterGames(games: GameInfo[], query: string, filter: PlayerFilter): GameInfo[] {
  return games.filter((g) => fitsPlayerFilter(g, filter) && matchesQuery(g, query));
}

/** Ladder mode: only games in `open` may be hosted. null means no ladder. */
export function isGameLocked(g: GameInfo, open: Set<string> | null): boolean {
  return !!open && !open.has(g.id);
}

/** Ordered category groups, for the unfiltered listbox. */
export function groupGames(games: GameInfo[]): { category: string; games: GameInfo[] }[] {
  const groups: { category: string; games: GameInfo[] }[] = [];
  for (const g of games) {
    const category = g.category ?? 'Other';
    let group = groups.find((x) => x.category === category);
    if (!group) { group = { category, games: [] }; groups.push(group); }
    group.games.push(g);
  }
  return groups;
}

/** The leaderboard's pinned first choice (#132): every game together. */
export const ALL_GAMES_ID = 'all';
export const ALL_GAMES_CATEGORY = 'All';

export function allGamesChoice(label: string): GameInfo {
  return {
    id: ALL_GAMES_ID, name: label, description: 'Every game, on one board',
    seats: [], minPlayers: 0, defaultConfig: {}, category: ALL_GAMES_CATEGORY, tags: ['all', 'every', 'leaderboard'],
  };
}

/** What the picker lists: the pinned All choice first (when there is one and the search matches it),
 *  then the games that fit the player-count chip and the search. The All choice ignores the chip. */
export function pickerChoices(games: GameInfo[], query: string, filter: PlayerFilter, all: GameInfo | null): GameInfo[] {
  const rest = filterGames(games, query, filter);
  if (!all) return rest;
  const q = query.trim().toLowerCase();
  const matches = !q || [all.name, all.description, ...(all.tags ?? [])].some((f) => f.toLowerCase().includes(q));
  return matches ? [all, ...rest] : rest;
}

/** The camera table's name sub-choice (#132). The first option, "Every game together" (value ''), is the default. */
export function cameraNameOptions(names: { key: string; name: string; games: number }[]): { value: string; label: string }[] {
  return [
    { value: '', label: 'Every game together' },
    ...names.map((n) => ({ value: n.key, label: `${n.name} (${n.games})` })),
  ];
}

/** Split text around the first case-insensitive match, for <mark> highlighting. */
export function highlightSegments(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim();
  if (!q) return [{ text, hit: false }];
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return [{ text, hit: false }];
  return [
    { text: text.slice(0, at), hit: false },
    { text: text.slice(at, at + q.length), hit: true },
    { text: text.slice(at + q.length), hit: false },
  ].filter((part) => part.text.length > 0);
}
