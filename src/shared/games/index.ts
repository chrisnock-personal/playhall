import type { GameModule } from '../game';
import { chess } from './chess';
import { fourInARow } from './fourinarow';
import { checkers } from './checkers';
import { snakes } from './snakes';
import { ludo } from './ludo';
import { seaBattle } from './seabattle';
import { blackjack } from './blackjack';
import { colourClash } from './colourclash';
import { poker } from './poker';
import { letterworks } from './letterworks';
import { realmDuel } from './realmduel';
import { manorMystery } from './manormystery';
import { cameraTable } from './cameratable';
import { ship2shore } from './ship2shore';
import { landgrab } from './landgrab';
import { whoDat } from './whodat';
import { poophead } from './poophead';
import { hearts } from './hearts';
import { spades } from './spades';
import { thirtyOne } from './thirtyone';
import { ginRummy } from './ginrummy';
import { bingo } from './bingo';
import { chineseCheckers } from './chinesecheckers';
import { roulette } from './roulette';
import { craps } from './craps';
import { bridge } from './bridge';
import { realmBattle } from './realmbattle';
import { clueWords } from './cluewords';
import { whatAmI } from './whatami';
import { fillTheBlank } from './filltheblank';
import { pong } from './pong';
import { carpetCommand } from './carpetcommand';
import { bountyBoard } from './bountyboard';
import { BOTS } from '../bots';

// Every built-in game, by id. Adding a game = writing its module here and its
// stage in src/client/games/.
export const GAMES: Record<string, GameModule<any, any>> = {
  [chess.id]: chess,
  [fourInARow.id]: fourInARow,
  [checkers.id]: checkers,
  [snakes.id]: snakes,
  [ludo.id]: ludo,
  [seaBattle.id]: seaBattle,
  [blackjack.id]: blackjack,
  [colourClash.id]: colourClash,
  [poker.id]: poker,
  [letterworks.id]: letterworks,
  [realmDuel.id]: realmDuel,
  [manorMystery.id]: manorMystery,
  [cameraTable.id]: cameraTable,
  [ship2shore.id]: ship2shore,
  [landgrab.id]: landgrab,
  [whoDat.id]: whoDat,
  [poophead.id]: poophead,
  [hearts.id]: hearts,
  [spades.id]: spades,
  [thirtyOne.id]: thirtyOne,
  [ginRummy.id]: ginRummy,
  [bingo.id]: bingo,
  [chineseCheckers.id]: chineseCheckers,
  [roulette.id]: roulette,
  [craps.id]: craps,
  [bridge.id]: bridge,
  [realmBattle.id]: realmBattle,
  [clueWords.id]: clueWords,
  [whatAmI.id]: whatAmI,
  [fillTheBlank.id]: fillTheBlank,
  [pong.id]: pong,
  [carpetCommand.id]: carpetCommand,
  [bountyBoard.id]: bountyBoard,
};

// Search/grouping metadata for the New room picker (#129). Kept in one place
// so every game module does not need its own category and tag fields.
const GAME_META: Record<string, { category: string; tags: string[] }> = {
  chess: { category: 'Classic', tags: ['board', 'strategy'] },
  fourinarow: { category: 'Classic', tags: ['board', 'quick'] },
  checkers: { category: 'Classic', tags: ['board', 'strategy'] },
  snakes: { category: 'Classic', tags: ['dice', 'family'] },
  ludo: { category: 'Classic', tags: ['dice', 'family'] },
  chinesecheckers: { category: 'Classic', tags: ['board', 'family'] },
  landgrab: { category: 'Classic', tags: ['board', 'trading'] },
  ship2shore: { category: 'Classic', tags: ['strategy', 'team'] },
  cameratable: { category: 'Classic', tags: ['board', 'camera'] },
  hearts: { category: 'Cards', tags: ['cards'] },
  spades: { category: 'Cards', tags: ['cards', 'partners'] },
  thirtyone: { category: 'Cards', tags: ['cards'] },
  ginrummy: { category: 'Cards', tags: ['cards'] },
  bridge: { category: 'Cards', tags: ['cards', 'partners'] },
  poophead: { category: 'Cards', tags: ['cards', 'family'] },
  blackjack: { category: 'Casino', tags: ['cards', 'casino'] },
  poker: { category: 'Casino', tags: ['cards', 'casino'] },
  roulette: { category: 'Casino', tags: ['casino', 'dice'] },
  craps: { category: 'Casino', tags: ['casino', 'dice'] },
  bingo: { category: 'Party', tags: ['family'] },
  cluewords: { category: 'Party', tags: ['word', 'team'] },
  whatami: { category: 'Party', tags: ['word', 'team'] },
  filltheblank: { category: 'Party', tags: ['word', 'party'] },
  whodat: { category: 'Party', tags: ['guess', 'family'] },
  bountyboard: { category: 'Party', tags: ['board', 'strategy'] },
  colourclash: { category: 'Quick', tags: ['cards', 'quick'] },
  letterworks: { category: 'Quick', tags: ['word', 'quick'] },
  seabattle: { category: 'Arcade', tags: ['strategy'] },
  realmduel: { category: 'Arcade', tags: ['strategy', 'fantasy'] },
  realmbattle: { category: 'Arcade', tags: ['strategy', 'fantasy', 'team'] },
  pong: { category: 'Arcade', tags: ['realtime', 'arcade'] },
  carpetcommand: { category: 'Arcade', tags: ['strategy', 'fog'] },
  manormystery: { category: 'Story', tags: ['mystery', 'team'] },
};

export function gameList() {
  return Object.values(GAMES).map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    howToPlay: g.howToPlay,
    seats: g.seats,
    minPlayers: g.minPlayers ?? g.seats.length,
    defaultConfig: g.defaultConfig,
    tableCamera: !!g.tableCamera,
    bots: !!BOTS[g.id],
    category: GAME_META[g.id]?.category ?? 'Other',
    tags: GAME_META[g.id]?.tags ?? [],
  }));
}
