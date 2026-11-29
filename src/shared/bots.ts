// Computer players (#18). A bot plays a seat from that seat's own view of the
// game (game.view(state, now, seat)), exactly what a person there would see,
// so it can't cheat; a model-backed player (#32) will get the same view. It
// returns the action to send, as a player's browser would, or null when it
// has nothing to do. The room (src/server/rooms/room.ts) asks it whenever the
// game is waiting for a bot seat, and falls back to the game's out-of-time
// move if the bot's answer is refused.

import { ship2shoreBot } from './games/ship2shore.bot';
import { landgrabBot } from './games/landgrab.bot';
import { chineseCheckersBot, checkersBot, fourBot, ludoBot, snakesBot, whoDatBot } from './games/board.bots';
import { blackjackBot, clashBot, heartsBot, pokerBot, realmBot, seaBot, poopheadBot, spadesBot, thirtyOneBot, ginBot, bingoBot, rouletteBot, crapsBot, realmBattleBot } from './games/card.bots';
import { chessBot } from './games/chess.bot';
import { bountyBoardBot } from './games/bountyboard.bot';
import { letterworksBot } from './games/letterworks.bot';
import { manorBot } from './games/manormystery.bot';
import { bridgeBot } from './games/bridge.bot';
import { ship2shoreTalk } from './games/ship2shore.talk';
import { fillBlankBot } from './games/filltheblank.bot';
import { clueWordsBot } from './games/cluewords.bot';
import { whatAmIBot } from './games/whatami.bot';
import { pongBot } from './games/pong.bot';

/** A bot: its seat's view and its seat in, the action it takes out. */
/** Word checks for bots of word games (on the server's word list). */
export interface BotWords { isWord(word: string): boolean; isPrefix(start: string): boolean }
/** How strong a computer player is (#62): gentle for children, fair by default, strong for practice. */
export type BotLevel = 'gentle' | 'fair' | 'strong';
export const BOT_LEVELS: BotLevel[] = ['gentle', 'fair', 'strong'];
/** Games whose bots play differently at each level (the others play one way). */
export const LEVELLED = [
  'chess', 'letterworks', 'manormystery', 'fourinarow', 'checkers',
  // Strategic card and board games (#106).
  'poker', 'hearts', 'spades', 'ginrummy', 'bridge',
  'realmduel', 'realmbattle', 'seabattle', 'chinesecheckers',
  'bountyboard',
  'pong',
  'landgrab',
];
/** Games with held controls rather than turns (#105): the room asks their bot
 *  after every tick, not just when someone is due to move. */
export const REALTIME_BOT_GAMES = ['pong'];
export type Bot = (view: unknown, seat: string, random: () => number, words?: BotWords, level?: BotLevel) => unknown | null;

/** The games that have bots, by game id. */
export const BOTS: Record<string, Bot> = {
  ship2shore: ship2shoreBot,
  landgrab: landgrabBot,
  snakes: snakesBot,
  ludo: ludoBot,
  fourinarow: fourBot,
  checkers: checkersBot,
  blackjack: blackjackBot,
  poker: pokerBot,
  colourclash: clashBot,
  seabattle: seaBot,
  realmduel: realmBot,
  whodat: whoDatBot,
  poophead: poopheadBot,
  hearts: heartsBot,
  spades: spadesBot,
  thirtyone: thirtyOneBot,
  ginrummy: ginBot,
  bingo: bingoBot,
  chess: chessBot,
  letterworks: letterworksBot,
  manormystery: manorBot,
  bridge: bridgeBot,
  roulette: rouletteBot,
  craps: crapsBot,
  realmbattle: realmBattleBot,
  chinesecheckers: chineseCheckersBot,
  filltheblank: fillBlankBot,
  cluewords: clueWordsBot,
  whatami: whatAmIBot,
  bountyboard: bountyBoardBot,
  pong: pongBot,
};

/** Answering at the table: games where players ask each other things
 *  (Ship2Shore: "what orders did you have?") let bots and AI players answer. */
export interface BotTalk {
  /** Whether this line from someone at the table asks this seat something it
   *  should answer. */
  asked(view: unknown, seat: string, text: string, names: Record<string, string>): boolean;
  /** What really happened, in words, for an AI player's prompt. */
  truth(view: unknown, seat: string): string | null;
  /** A rule bot's answer: the truth, or a lie where the truth gives it away. */
  answer(view: unknown, seat: string, random: () => number): string | null;
  /** Whether this seat may talk now. */
  canTalk(view: unknown, seat: string): boolean;
}

export const BOT_TALK: Record<string, BotTalk> = {
  ship2shore: ship2shoreTalk,
};

/** Bots' seats hold a made-up id with this prefix, never a real account. */
export const BOT_ID_PREFIX = 'bot:';
export const isBotId = (userId: string | null | undefined) => !!userId && userId.startsWith(BOT_ID_PREFIX);

/** Bots' names, one per seat of the biggest table. */
export const BOT_NAMES = ['Ada', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Greta', 'Hugo', 'Ines', 'Jory', 'Kit'];

/** A name not already at the table: "Ada (bot)", or "Ada (AI)" for a
 *  model-played seat (#32). */
export function botName(taken: string[], kind: string = 'bot'): string {
  const n = BOT_NAMES.find((x) => !taken.some((t) => t.startsWith(`${x} (`)));
  return n ? `${n} (${kind})` : `${kind === 'AI' ? 'AI' : 'Bot'} ${taken.length + 1}`;
}
