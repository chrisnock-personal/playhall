// Landgrab: a compact 24-space property-trading board game for 2-6 players.
// Port Briar theme, our own names/art (no trademarks). See docs/landgrab.md.
// v1: buying, rent, building, mortgaging, jail, cards, auctions, trades,
// debt/bankruptcy, 20-round net-worth scoring, rule bots, deterministic replays.

import type { GameModule, GameResult, SeatId } from '../game';
import { randInt, withHistory, type GameHistory } from './history';

export const SEATS = ['amber', 'teal', 'violet', 'rose', 'lime', 'blue'] as const;
export type LandgrabSeat = (typeof SEATS)[number];
export type Phase = 'roll' | 'buy' | 'auction' | 'build' | 'trade' | 'debt';
export type SpaceKind = 'start' | 'district' | 'ferry' | 'utility' | 'event' | 'tax' | 'jail' | 'parking' | 'go-to-jail';

export interface DistrictGroup { kind: 'district'; id: string; name: string; colour: string; price: number; }
export interface FerryGroup { kind: 'ferry'; id: 'ferries'; name: string; }
export interface UtilityGroup { kind: 'utility'; id: 'utilities'; name: string; }
export type Group = DistrictGroup | FerryGroup | UtilityGroup;

export interface Space {
  id: number;
  name: string;
  kind: SpaceKind;
  group?: string; // group id
}

export interface CardDef { id: string; deck: 'harbour' | 'ledger'; text: string; }

export const GROUPS: Group[] = [
  { kind: 'district', id: 'oldtown', name: 'Old Town', colour: '#8b5a2b', price: 60 },
  { kind: 'district', id: 'dockside', name: 'Dockside', colour: '#87ceeb', price: 100 },
  { kind: 'district', id: 'market', name: 'Market Row', colour: '#d87093', price: 140 },
  { kind: 'district', id: 'uptown', name: 'Uptown', colour: '#ffa500', price: 180 },
  { kind: 'district', id: 'hillcrest', name: 'Hillcrest', colour: '#e03030', price: 220 },
  { kind: 'district', id: 'crown', name: 'Crown Heights', colour: '#ffd700', price: 260 },
  { kind: 'ferry', id: 'ferries', name: 'Ferries' },
  { kind: 'utility', id: 'utilities', name: 'Utilities' },
];

export const GROUP_BY_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g])) as Record<string, Group>;

// 24-space Port Briar board: 6 two-property districts, 2 ferries, 2 utilities,
// 3 event spaces (1 Harbour Post, 2 Town Ledger), 1 tax, 4 corners.
// Names follow the mockup / Port Briar theme; no trademarks.
export const BOARD: Space[] = [
  { id: 0, name: 'Start', kind: 'start' },
  { id: 1, name: 'Old Town', kind: 'district', group: 'oldtown' },
  { id: 2, name: 'Old Wharf', kind: 'district', group: 'oldtown' },
  { id: 3, name: 'Harbour Post', kind: 'event' },
  { id: 4, name: 'North Ferry', kind: 'ferry', group: 'ferries' },
  { id: 5, name: 'Dockside', kind: 'district', group: 'dockside' },
  { id: 6, name: 'Pier Lane', kind: 'district', group: 'dockside' },
  { id: 7, name: 'Tide Dues', kind: 'tax' },
  { id: 8, name: 'Tide Lock', kind: 'jail' },
  { id: 9, name: 'Market Row', kind: 'district', group: 'market' },
  { id: 10, name: 'Stall Street', kind: 'district', group: 'market' },
  { id: 11, name: 'Fresh Water', kind: 'utility', group: 'utilities' },
  { id: 12, name: 'South Ferry', kind: 'ferry', group: 'ferries' },
  { id: 13, name: 'Uptown', kind: 'district', group: 'uptown' },
  { id: 14, name: 'High Street', kind: 'district', group: 'uptown' },
  { id: 15, name: 'Town Ledger', kind: 'event' },
  { id: 16, name: 'Safe Mooring', kind: 'parking' },
  { id: 17, name: 'Hillcrest', kind: 'district', group: 'hillcrest' },
  { id: 18, name: 'Ridge Road', kind: 'district', group: 'hillcrest' },
  { id: 19, name: 'Harbour Light', kind: 'utility', group: 'utilities' },
  { id: 20, name: 'Fog Warning', kind: 'go-to-jail' },
  { id: 21, name: 'Crown Heights', kind: 'district', group: 'crown' },
  { id: 22, name: 'Crown Lane', kind: 'district', group: 'crown' },
  { id: 23, name: 'Town Ledger', kind: 'event' },
];

export const SPACE_COUNT = BOARD.length; // 24

export const START_CASH = 1500;
export const PASS_START = 200;
export const JAIL_FINE = 50;
export const MAX_JAIL_TURNS = 3;
export const MAX_DOUBLES = 3;
export const FERRY_PRICE = 200;
export const UTILITY_PRICE = 150;
export const TAX_DUES = 100; // Tide Dues (income tax analogue)
/** Tax amounts by space id. Space 19 was the second tax (Harbour Tax) until
 *  #137 put the second works there; only Tide Dues remains. */
export const TAX_BY_SPACE: Record<number, number> = { 7: TAX_DUES };

export type BuildLevel = 0 | 1 | 2 | 3 | 4; // 0=none,1-3 cottages,4=lodge

export interface Owned {
  owner: SeatId;
  mortgaged: boolean;
  /** Districts only: 0-3 cottages, 4 lodge. */
  build: BuildLevel;
}

export interface AuctionState {
  space: number;
  bids: Record<SeatId, number>;
  passed: SeatId[];
  current: SeatId; // whose bid turn it is
  leader: SeatId | null;
  lastBid: number;
}

export interface TradeOffer {
  from: SeatId;
  to: SeatId;
  giveProps: number[];
  giveCash: number;
  wantProps: number[];
  wantCash: number;
  /** Cards not in v1 board state except jail cards; kept for completeness. */
  giveJailCards: number;
  wantJailCards: number;
}

export interface DebtState {
  debtor: SeatId;
  creditor: SeatId | 'bank';
  amount: number;
  reason: string;
}

export interface LogEntry { text: string }

export interface LandgrabState {
  config: { rounds: number };
  order: SeatId[];
  cash: Record<SeatId, number>;
  pos: Record<SeatId, number>;
  jailed: Record<SeatId, boolean>;
  jailTurns: Record<SeatId, number>;
  jailCards: Record<SeatId, number>;
  doubles: number;
  owned: Record<number, Owned>; // by space id, only ownable spaces
  bankrupt: SeatId[];
  phase: Phase;
  turn: SeatId;
  dice: [number, number] | null;
  /** Space the current buy/auction decision is about. */
  pendingSpace: number | null;
  auction: AuctionState | null;
  trade: TradeOffer | null;
  debt: DebtState | null;
  rolled: boolean; // has rolled this turn (controls build/end before roll?)
  round: number; // 1-based, increments when we pass back to first active player
  turnCount: number; // total player turns taken
  startSeat: SeatId;
  harbourDeck: string[];
  ledgerDeck: string[];
  harbourDiscard: string[];
  ledgerDiscard: string[];
  log: LogEntry[];
  result: GameResult | null;
  history?: GameHistory;
}

export type LandgrabAction =
  | { type: 'roll' }
  | { type: 'buy' }
  | { type: 'decline-buy' }
  | { type: 'bid'; amount: number } // amount is delta +10/+50 encoded as 10|50, or absolute? we'll accept {delta:10|50}
  | { type: 'pass-bid' }
  | { type: 'build'; space: number }
  | { type: 'sell'; space: number }
  | { type: 'mortgage'; space: number }
  | { type: 'unmortgage'; space: number }
  | { type: 'offer'; to: SeatId; giveProps?: number[]; giveCash?: number; wantProps?: number[]; wantCash?: number; giveJailCards?: number; wantJailCards?: number }
  | { type: 'accept-trade' }
  | { type: 'decline-trade' }
  | { type: 'pay-debt' }
  | { type: 'bankrupt' }
  | { type: 'end-turn' }
  | { type: 'use-jail-card' }
  | { type: 'pay-jail-fine' };

export interface LandgrabView {
  order: SeatId[];
  cash: Record<SeatId, number>;
  pos: Record<SeatId, number>;
  jailed: Record<SeatId, boolean>;
  jailTurns: Record<SeatId, number>;
  jailCards: Record<SeatId, number>;
  owned: Record<number, Owned>;
  bankrupt: SeatId[];
  phase: Phase;
  turn: SeatId;
  dice: [number, number] | null;
  pendingSpace: number | null;
  auction: AuctionState | null;
  trade: TradeOffer | null;
  debt: DebtState | null;
  rolled: boolean;
  doubles: number;
  round: number;
  rounds: number;
  log: LogEntry[];
  result: GameResult | null;
  you: SeatId | null;
  /** Ownable spaces metadata for client convenience. */
  board: Space[];
  groups: Group[];
}


export function spacePrice(space: Space): number {
  if (space.kind === 'district') return (GROUP_BY_ID[space.group!] as DistrictGroup).price;
  if (space.kind === 'ferry') return FERRY_PRICE;
  if (space.kind === 'utility') return UTILITY_PRICE;
  return 0;
}

export function isOwnable(space: Space): boolean {
  return space.kind === 'district' || space.kind === 'ferry' || space.kind === 'utility';
}

export function spacesInGroup(groupId: string): Space[] {
  return BOARD.filter((s) => s.group === groupId);
}

// Rent table for 2-property districts. Index by build level: 0 unimproved,1,2,3 cottage,4 lodge.
// Values are reasonable/deterministic; monopoly doubles unimproved rent.
const DISTRICT_RENT: Record<number, [number, number, number, number, number]> = {
  60: [6, 30, 90, 160, 250],
  100: [10, 50, 150, 250, 350],
  140: [14, 70, 200, 320, 450],
  180: [18, 90, 250, 400, 550],
  220: [22, 110, 300, 460, 650],
  260: [26, 130, 360, 520, 750],
};

export function districtRent(price: number, build: BuildLevel, monopoly: boolean): number {
  const row = DISTRICT_RENT[price];
  if (!row) return Math.floor(price / 10) * (monopoly && build === 0 ? 2 : 1);
  if (build === 0) return monopoly ? row[0] * 2 : row[0];
  return row[build];
}

export function ferryRent(ferriesOwned: number): number {
  return [0, 25, 50, 100, 200][Math.max(0, Math.min(4, ferriesOwned))];
}

export function utilityRent(utilitiesOwned: number, diceTotal: number): number {
  return diceTotal * (utilitiesOwned >= 2 ? 10 : 4);
}

export function houseCost(space: Space): number {
  if (space.kind !== 'district') return 0;
  const price = (GROUP_BY_ID[space.group!] as DistrictGroup).price;
  return Math.floor(price / 2);
}

export function mortgageValue(space: Space): number {
  return Math.floor(spacePrice(space) / 2);
}

export function unmortgageCost(space: Space): number {
  return Math.floor(mortgageValue(space) * 1.1); // 55%
}

// Harbour Post / Town Ledger cards. Keep simple, deterministic effects.
export const HARBOUR_CARDS: CardDef[] = [
  { id: 'h1', deck: 'harbour', text: 'Fair winds: advance to Start and collect 200.' },
  { id: 'h2', deck: 'harbour', text: 'Dock fee refund: collect 50.' },
  { id: 'h3', deck: 'harbour', text: 'Rough tide: pay 50.' },
  { id: 'h4', deck: 'harbour', text: 'Get Out of Tide Lock Free. Keep this card.' },
  { id: 'h5', deck: 'harbour', text: 'Go to Tide Lock. Do not pass Start.' },
  { id: 'h6', deck: 'harbour', text: 'Harbourmaster prize: collect 100.' },
  { id: 'h7', deck: 'harbour', text: 'Boat repairs: pay 25 per cottage, 100 per lodge.' },
  { id: 'h8', deck: 'harbour', text: 'Advance to North Ferry. If unowned you may buy it.' },
];
export const LEDGER_CARDS: CardDef[] = [
  { id: 'l1', deck: 'ledger', text: 'Ledger bonus: collect 100.' },
  { id: 'l2', deck: 'ledger', text: 'Doctor\'s bill: pay 50.' },
  { id: 'l3', deck: 'ledger', text: 'Get Out of Tide Lock Free. Keep this card.' },
  { id: 'l4', deck: 'ledger', text: 'Go to Tide Lock. Do not pass Start.' },
  { id: 'l5', deck: 'ledger', text: 'Street repairs: pay 40 per cottage, 115 per lodge.' },
  { id: 'l6', deck: 'ledger', text: 'From sale of stock: collect 50.' },
  { id: 'l7', deck: 'ledger', text: 'Advance to Safe Mooring.' },
  { id: 'l8', deck: 'ledger', text: 'Pay each player 20.' },
];
export const CARD_BY_ID = Object.fromEntries([...HARBOUR_CARDS, ...LEDGER_CARDS].map((c) => [c.id, c]));


function shuffle<T>(arr: T[], random: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(random, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function cardIds(deck: 'harbour' | 'ledger'): string[] {
  return (deck === 'harbour' ? HARBOUR_CARDS : LEDGER_CARDS).map((c) => c.id);
}

function initialDecks(random: () => number) {
  return {
    harbourDeck: shuffle(cardIds('harbour'), random),
    ledgerDeck: shuffle(cardIds('ledger'), random),
    harbourDiscard: [] as string[],
    ledgerDiscard: [] as string[],
  };
}

function drawCard(s: LandgrabState, deck: 'harbour' | 'ledger', random: () => number): { state: LandgrabState; card: string } {
  const deckKey = deck === 'harbour' ? 'harbourDeck' : 'ledgerDeck';
  const discKey = deck === 'harbour' ? 'harbourDiscard' : 'ledgerDiscard';
  let d = [...s[deckKey]];
  let disc = [...s[discKey]];
  if (d.length === 0) {
    d = shuffle(disc, random);
    disc = [];
  }
  const [card, ...rest] = d;
  return { state: { ...s, [deckKey]: rest, [discKey]: disc }, card };
}

function discardCard(s: LandgrabState, card: string): LandgrabState {
  const def = CARD_BY_ID[card];
  if (!def) return s;
  if (def.deck === 'harbour') return { ...s, harbourDiscard: [...s.harbourDiscard, card] };
  return { ...s, ledgerDiscard: [...s.ledgerDiscard, card] };
}


function activePlayers(s: LandgrabState): SeatId[] {
  return s.order.filter((p) => !s.bankrupt.includes(p));
}

function ownsGroup(s: LandgrabState, seat: SeatId, groupId: string): boolean {
  const spaces = spacesInGroup(groupId);
  return spaces.length > 0 && spaces.every((sp) => s.owned[sp.id]?.owner === seat);
}

function groupCount(s: LandgrabState, seat: SeatId, groupId: string): number {
  return spacesInGroup(groupId).filter((sp) => s.owned[sp.id]?.owner === seat).length;
}

function groupHasBuildings(s: LandgrabState, groupId: string): boolean {
  return spacesInGroup(groupId).some((sp) => (s.owned[sp.id]?.build ?? 0) > 0);
}

function canBuildOn(s: LandgrabState, seat: SeatId, spaceId: number): string | null {
  const sp = BOARD[spaceId];
  if (!sp || sp.kind !== 'district') return 'Not a district';
  const o = s.owned[spaceId];
  if (!o || o.owner !== seat) return 'You do not own it';
  if (o.mortgaged) return 'Property is mortgaged';
  if (!ownsGroup(s, seat, sp.group!)) return 'Need the full set';
  if (groupHasAnyMortgage(s, sp.group!)) return 'Group has a mortgaged property';
  if (o.build >= 4) return 'Already fully built';
  const group = spacesInGroup(sp.group!);
  const builds = group.map((g) => s.owned[g.id]?.build ?? 0);
  const min = Math.min(...builds);
  if (o.build > min) return 'Build evenly';
  if (s.cash[seat] < houseCost(sp)) return 'Not enough cash';
  return null;
}

function groupHasAnyMortgage(s: LandgrabState, groupId: string): boolean {
  return spacesInGroup(groupId).some((sp) => s.owned[sp.id]?.mortgaged);
}

function canSellOn(s: LandgrabState, seat: SeatId, spaceId: number): string | null {
  const sp = BOARD[spaceId];
  if (!sp || sp.kind !== 'district') return 'Not a district';
  const o = s.owned[spaceId];
  if (!o || o.owner !== seat) return 'You do not own it';
  if (o.build <= 0) return 'No buildings';
  const group = spacesInGroup(sp.group!);
  const builds = group.map((g) => s.owned[g.id]?.build ?? 0);
  const max = Math.max(...builds);
  if (o.build < max) return 'Sell evenly';
  return null;
}

function canMortgage(s: LandgrabState, seat: SeatId, spaceId: number): string | null {
  const sp = BOARD[spaceId];
  if (!sp || !isOwnable(sp)) return 'Not ownable';
  const o = s.owned[spaceId];
  if (!o || o.owner !== seat) return 'You do not own it';
  if (o.mortgaged) return 'Already mortgaged';
  if (sp.kind === 'district' && groupHasBuildings(s, sp.group!)) return 'Sell buildings first';
  return null;
}

function canUnmortgage(s: LandgrabState, seat: SeatId, spaceId: number): string | null {
  const sp = BOARD[spaceId];
  const o = s.owned[spaceId];
  if (!sp || !o || o.owner !== seat) return 'You do not own it';
  if (!o.mortgaged) return 'Not mortgaged';
  if (s.cash[seat] < unmortgageCost(sp)) return 'Not enough cash';
  return null;
}

function rentFor(s: LandgrabState, spaceId: number, diceTotal: number): number {
  const sp = BOARD[spaceId];
  const o = s.owned[spaceId];
  if (!sp || !o || o.mortgaged) return 0;
  if (sp.kind === 'district') {
    const group = GROUP_BY_ID[sp.group!] as DistrictGroup;
    const mono = ownsGroup(s, o.owner, sp.group!);
    return districtRent(group.price, o.build, mono);
  }
  if (sp.kind === 'ferry') return ferryRent(groupCount(s, o.owner, 'ferries'));
  if (sp.kind === 'utility') return utilityRent(groupCount(s, o.owner, 'utilities'), diceTotal);
  return 0;
}

function netWorth(s: LandgrabState, seat: SeatId): number {
  let worth = s.cash[seat] ?? 0;
  for (const sp of BOARD) {
    const o = s.owned[sp.id];
    if (!o || o.owner !== seat) continue;
    worth += mortgageValue(sp);
    if (sp.kind === 'district' && o.build > 0) worth += o.build * Math.floor(houseCost(sp) / 2);
  }
  worth += (s.jailCards[seat] ?? 0) * 50;
  return worth;
}


function logMsg(s: LandgrabState, text: string): LandgrabState {
  return { ...s, log: [...s.log.slice(-59), { text }] };
}

function ownerOf(s: LandgrabState, spaceId: number): SeatId | null {
  return s.owned[spaceId]?.owner ?? null;
}

function giveCash(s: LandgrabState, from: SeatId | 'bank', to: SeatId | 'bank', amount: number): LandgrabState {
  if (amount <= 0) return s;
  const cash = { ...s.cash };
  if (from !== 'bank') cash[from] = (cash[from] ?? 0) - amount;
  if (to !== 'bank') cash[to] = (cash[to] ?? 0) + amount;
  return { ...s, cash };
}

function transferProperty(s: LandgrabState, spaceId: number, to: SeatId | 'bank'): LandgrabState {
  const owned = { ...s.owned };
  if (to === 'bank') {
    delete owned[spaceId];
  } else {
    const o = owned[spaceId];
    owned[spaceId] = { owner: to, mortgaged: o?.mortgaged ?? false, build: 0 };
  }
  return { ...s, owned };
}

function nextActive(s: LandgrabState, from: SeatId): SeatId {
  const active = activePlayers(s);
  if (active.length === 0) return from;
  const idx = active.indexOf(from);
  if (idx < 0) return active[0];
  return active[(idx + 1) % active.length];
}

function advanceRoundIfNeeded(s: LandgrabState, next: SeatId): LandgrabState {
  // A round ends when play wraps past the start seat's place in the seating order.
  // Each seat is measured by its distance from the start seat, counting bankrupt
  // seats too, so the round still advances when the start seat is out. This is
  // worked out from the current state, so games already in progress need no migration.
  const n = s.order.length;
  const origin = s.order.indexOf(s.startSeat);
  const from = s.order.indexOf(s.turn);
  const to = s.order.indexOf(next);
  if (origin < 0 || from < 0 || to < 0) return s;
  const rank = (i: number) => (i - origin + n) % n;
  if (rank(to) < rank(from)) return { ...s, round: s.round + 1 };
  return s;
}


function placementResult(s: LandgrabState, reason: string): GameResult {
  const active = activePlayers(s);
  const worth = (p: SeatId) => netWorth(s, p);
  const bankruptOrder = [...s.bankrupt]; // earlier bankrupt = worse
  // Active players ranked by net worth desc, cash desc, properties desc
  const rankedActive = [...active].sort((a, b) => {
    const dw = worth(b) - worth(a); if (dw) return dw;
    const dc = (s.cash[b] ?? 0) - (s.cash[a] ?? 0); if (dc) return dc;
    const pc = BOARD.filter(sp => s.owned[sp.id]?.owner === b).length - BOARD.filter(sp => s.owned[sp.id]?.owner === a).length;
    return pc;
  });
  // bankrupt players after active, last bankrupt last
  const rankedBankrupt = [...bankruptOrder].reverse();
  const ranked = [...rankedActive, ...rankedBankrupt.filter(p => !rankedActive.includes(p))];
  // group ties by same worth/cash/props among non-bankrupt? keep simple: equal worth+cash+props tie
  const placings: SeatId[][] = [];
  for (const p of ranked) {
    const prev = placings[placings.length - 1];
    if (prev) {
      const q = prev[0];
      const tie = !s.bankrupt.includes(p) && !s.bankrupt.includes(q) && worth(p) === worth(q) && (s.cash[p] ?? 0) === (s.cash[q] ?? 0)
        && BOARD.filter(sp => s.owned[sp.id]?.owner === p).length === BOARD.filter(sp => s.owned[sp.id]?.owner === q).length;
      if (tie) { prev.push(p); continue; }
    }
    placings.push([p]);
  }
  const winner = placings[0]?.length === 1 ? placings[0][0] : null;
  return { winner, placings, reason };
}

function isGameOver(s: LandgrabState): GameResult | null {
  const active = activePlayers(s);
  if (active.length === 1) return { winner: active[0], placings: [active, ...[...s.bankrupt].reverse().map(p => [p])], reason: 'last player standing' };
  if (active.length === 0) return { winner: null, reason: 'everyone bankrupt', nobodyWins: true };
  if (s.round > s.config.rounds) return placementResult(s, `${s.config.rounds} rounds complete`);
  return null;
}


function beginDebt(s: LandgrabState, debtor: SeatId, creditor: SeatId | 'bank', amount: number, reason: string): LandgrabState {
  const next: LandgrabState = { ...s, phase: 'debt', debt: { debtor, creditor, amount, reason }, turn: debtor, pendingSpace: null, auction: null, trade: null };
  return logMsg(next, `${debtor} owes ${amount} to ${creditor === 'bank' ? 'the bank' : creditor}: ${reason}`);
}

function liquidateForDebt(s: LandgrabState, seat: SeatId): LandgrabState {
  // Sell buildings cheapest-first (by house cost, then space id), evenly within group by selling highest-build first as required.
  let next = s;
  let changed = true;
  while (changed) {
    changed = false;
    const candidates: number[] = [];
    for (const sp of BOARD) {
      const o = next.owned[sp.id];
      if (!o || o.owner !== seat || sp.kind !== 'district' || o.build <= 0) continue;
      if (canSellOn(next, seat, sp.id) === null) candidates.push(sp.id);
    }
    candidates.sort((a, b) => {
      const ha = houseCost(BOARD[a]), hb = houseCost(BOARD[b]);
      if (ha !== hb) return ha - hb;
      return a - b;
    });
    if (candidates.length) {
      next = sellBuilding(next, seat, candidates[0], true);
      changed = true;
    }
  }
  // Mortgage unmortgaged properties cheapest-first.
  const mortCandidates = BOARD.filter(sp => {
    const o = next.owned[sp.id];
    return o?.owner === seat && !o.mortgaged && isOwnable(sp) && !(sp.kind === 'district' && groupHasBuildings(next, sp.group!));
  }).sort((a, b) => spacePrice(a) - spacePrice(b) || a.id - b.id);
  for (const sp of mortCandidates) {
    const o = next.owned[sp.id];
    if (!o || o.owner !== seat || o.mortgaged) continue;
    if (sp.kind === 'district' && groupHasBuildings(next, sp.group!)) continue;
    next = mortgageProperty(next, seat, sp.id, true);
  }
  return next;
}

function declareBankruptcy(s: LandgrabState, debtor: SeatId, creditor: SeatId | 'bank'): LandgrabState {
  let next = logMsg(s, `${debtor} is bankrupt`);
  // transfer all assets
  const ownedIds = BOARD.filter(sp => next.owned[sp.id]?.owner === debtor).map(sp => sp.id);
  for (const id of ownedIds) {
    const o = next.owned[id];
    if (!o) continue;
    if (creditor === 'bank') {
      // return to bank, unmortgaged, no buildings; auctioned off? doc says assets pass to creditor or bank; for bank keep simple: return to bank.
      const owned = { ...next.owned };
      delete owned[id];
      next = { ...next, owned };
    } else {
      const owned = { ...next.owned };
      owned[id] = { owner: creditor, mortgaged: o.mortgaged, build: 0 };
      next = { ...next, owned };
      // creditor must immediately pay 10% of mortgage value to unmortgage kept mortgaged? standard rule: new owner must pay 10% now or later.
      // v1 reasonable deterministic: auto-unmortgage fee charged now if creditor can afford, else keep mortgaged (fee due on unmortgage already 55% covers; we'll charge 10% transfer fee now to bank where possible).
      if (o.mortgaged) {
        const fee = Math.floor(mortgageValue(BOARD[id]) * 0.1);
        if (next.cash[creditor] >= fee) next = giveCash(next, creditor, 'bank', fee);
      }
    }
  }
  // jail cards and remaining cash
  const remainingCash = Math.max(0, next.cash[debtor] ?? 0);
  if (creditor !== 'bank') {
    next = { ...next, jailCards: { ...next.jailCards, [creditor]: (next.jailCards[creditor] ?? 0) + (next.jailCards[debtor] ?? 0) } };
    next = giveCash(next, debtor, creditor, remainingCash);
  }
  next = { ...next, jailCards: { ...next.jailCards, [debtor]: 0 }, cash: { ...next.cash, [debtor]: 0 } };
  next = { ...next, bankrupt: [...next.bankrupt, debtor], debt: null, auction: null, trade: null };
  // if debtor was turn holder in auction/trade weirdness, caller handles; normal debt phase handled below
  return next;
}


function payRentIfOwed(s: LandgrabState, payer: SeatId, spaceId: number, diceTotal: number): LandgrabState {
  const o = s.owned[spaceId];
  if (!o) return s;
  const owner = o.owner;
  if (owner === payer || s.bankrupt.includes(owner)) return s;
  const rent = rentFor(s, spaceId, diceTotal);
  if (rent <= 0) return s;
  let next = logMsg(s, `${payer} pays ${rent} rent to ${owner}`);
  if ((next.cash[payer] ?? 0) < rent) {
    next = beginDebt(next, payer, owner, rent, `rent on ${BOARD[spaceId].name}`);
  } else {
    next = giveCash(next, payer, owner, rent);
  }
  return next;
}

function sendToJail(s: LandgrabState, seat: SeatId): LandgrabState {
  return {
    ...logMsg(s, `${seat} goes to Tide Lock`),
    pos: { ...s.pos, [seat]: 8 },
    jailed: { ...s.jailed, [seat]: true },
    jailTurns: { ...s.jailTurns, [seat]: 0 },
    doubles: 0,
    pendingSpace: null,
    auction: null,
  };
}

function landOn(s: LandgrabState, seat: SeatId, spaceId: number, diceTotal: number, random: () => number): LandgrabState {
  const sp = BOARD[spaceId];
  let next = s;
  if (sp.kind === 'go-to-jail') return sendToJail(next, seat);
  if (sp.kind === 'tax') {
    const amount = TAX_BY_SPACE[sp.id] ?? 0;
    next = logMsg(next, `${seat} pays ${amount} ${sp.name}`);
    if ((next.cash[seat] ?? 0) < amount) return beginDebt(next, seat, 'bank', amount, sp.name);
    return giveCash(next, seat, 'bank', amount);
  }
  if (sp.kind === 'event') {
    const deck = sp.name === 'Harbour Post' ? 'harbour' : 'ledger';
    const drawn = drawCard(next, deck, random);
    next = drawn.state;
    const card = drawn.card;
    next = logMsg(next, `${seat} draws ${CARD_BY_ID[card].text}`);
    next = applyCard(next, seat, card, diceTotal, random);
    return next;
  }
  if (isOwnable(sp)) {
    const owner = ownerOf(next, spaceId);
    if (!owner) {
      return { ...next, phase: 'buy', pendingSpace: spaceId };
    }
    return payRentIfOwed(next, seat, spaceId, diceTotal);
  }
  return next;
}

function moveSeat(s: LandgrabState, seat: SeatId, steps: number, collectStart: boolean, random: () => number): LandgrabState {
  const from = s.pos[seat] ?? 0;
  let to = (from + steps) % SPACE_COUNT;
  let next = s;
  if (collectStart && from + steps >= SPACE_COUNT) {
    next = giveCash(next, 'bank', seat, PASS_START);
    next = logMsg(next, `${seat} passes Start and collects ${PASS_START}`);
  }
  next = { ...next, pos: { ...next.pos, [seat]: to } };
  next = landOn(next, seat, to, steps, random);
  return next;
}

function applyCard(s: LandgrabState, seat: SeatId, card: string, diceTotal: number, random: () => number): LandgrabState {
  let next = s;
  switch (card) {
    case 'h1':
      next = giveCash(next, 'bank', seat, PASS_START);
      next = { ...next, pos: { ...next.pos, [seat]: 0 } };
      return discardCard(next, card);
    case 'h2': next = giveCash(next, 'bank', seat, 50); return discardCard(next, card);
    case 'h3':
      if ((next.cash[seat] ?? 0) < 50) return beginDebt(discardCard(next, card), seat, 'bank', 50, 'Harbour Post');
      return discardCard(giveCash(next, seat, 'bank', 50), card);
    case 'h4': next = { ...next, jailCards: { ...next.jailCards, [seat]: (next.jailCards[seat] ?? 0) + 1 } }; return next; // kept
    case 'h5': return discardCard(sendToJail(next, seat), card);
    case 'h6': next = giveCash(next, 'bank', seat, 100); return discardCard(next, card);
    case 'h7': {
      const amt = repairCost(next, seat, 25, 100);
      next = discardCard(next, card);
      if ((next.cash[seat] ?? 0) < amt) return beginDebt(next, seat, 'bank', amt, 'repairs');
      return giveCash(next, seat, 'bank', amt);
    }
    case 'h8': {
      next = discardCard(next, card);
      const dest = 4;
      const from = next.pos[seat];
      if (dest < from) { next = giveCash(next, 'bank', seat, PASS_START); next = logMsg(next, `${seat} passes Start and collects ${PASS_START}`); }
      next = { ...next, pos: { ...next.pos, [seat]: dest } };
      return landOn(next, seat, dest, diceTotal, random);
    }
    case 'l1': next = giveCash(next, 'bank', seat, 100); return discardCard(next, card);
    case 'l2':
      next = discardCard(next, card);
      if ((next.cash[seat] ?? 0) < 50) return beginDebt(next, seat, 'bank', 50, 'Doctor\'s bill');
      return giveCash(next, seat, 'bank', 50);
    case 'l3': next = { ...next, jailCards: { ...next.jailCards, [seat]: (next.jailCards[seat] ?? 0) + 1 } }; return next;
    case 'l4': return discardCard(sendToJail(next, seat), card);
    case 'l5': {
      const amt = repairCost(next, seat, 40, 115);
      next = discardCard(next, card);
      if ((next.cash[seat] ?? 0) < amt) return beginDebt(next, seat, 'bank', amt, 'street repairs');
      return giveCash(next, seat, 'bank', amt);
    }
    case 'l6': next = giveCash(next, 'bank', seat, 50); return discardCard(next, card);
    case 'l7': next = discardCard(next, card); next = { ...next, pos: { ...next.pos, [seat]: 16 } }; return next;
    case 'l8': {
      next = discardCard(next, card);
      const others = activePlayers(next).filter(p => p !== seat);
      const total = others.length * 20;
      if ((next.cash[seat] ?? 0) < total) return beginDebt(next, seat, 'bank', total, 'pay each player'); // simplified: pay bank then distribute? better distribute possible; but debt to bank is simple.
      for (const p of others) next = giveCash(next, seat, p, 20);
      return next;
    }
    default: return discardCard(next, card);
  }
}

function repairCost(s: LandgrabState, seat: SeatId, perCottage: number, perLodge: number): number {
  let amt = 0;
  for (const sp of BOARD) {
    const o = s.owned[sp.id];
    if (!o || o.owner !== seat || sp.kind !== 'district') continue;
    if (o.build >= 4) amt += perLodge;
    else amt += o.build * perCottage;
  }
  return amt;
}


function startAuction(s: LandgrabState, spaceId: number): LandgrabState {
  const current = s.turn; // start at current player; doc says sequential clockwise
  const auction: AuctionState = {
    space: spaceId,
    bids: {},
    passed: [],
    current,
    leader: null,
    lastBid: 0,
  };
  return logMsg({ ...s, phase: 'auction', auction, pendingSpace: spaceId }, `Auction starts for ${BOARD[spaceId].name}`);
}

function auctionNextBidder(s: LandgrabState): SeatId | null {
  const a = s.auction!;
  const active = activePlayers(s).filter(p => !a.passed.includes(p));
  if (active.length === 0) return null;
  if (active.length === 1 && a.leader === active[0]) return null;
  const order = activePlayers(s);
  let idx = order.indexOf(a.current);
  for (let i = 0; i < order.length; i++) {
    idx = (idx + 1) % order.length;
    const p = order[idx];
    if (!a.passed.includes(p) && !s.bankrupt.includes(p)) {
      if (active.length === 1 && p === a.leader) return null;
      return p;
    }
  }
  return null;
}

function settleAuction(s: LandgrabState): LandgrabState {
  const a = s.auction!;
  let next: LandgrabState = { ...s, auction: null, pendingSpace: null };
  if (a.leader && a.lastBid > 0) {
    const leader = a.leader;
    const price = a.lastBid;
    if ((next.cash[leader] ?? 0) >= price) {
      next = giveCash(next, leader, 'bank', price);
      next = { ...next, owned: { ...next.owned, [a.space]: { owner: leader, mortgaged: false, build: 0 } } };
      next = logMsg(next, `${leader} wins ${BOARD[a.space].name} for ${price}`);
    } else {
      next = logMsg(next, `${leader} cannot afford winning bid; auction voided`);
    }
  } else {
    next = logMsg(next, `No bids for ${BOARD[a.space].name}`);
  }
  // after auction, return to build phase for turn player (unless debt or game over)
  next = { ...next, phase: 'build', turn: s.turn };
  return next;
}


function endTurn(s: LandgrabState): LandgrabState {
  let next: LandgrabState = { ...s, trade: null, auction: null, pendingSpace: null, dice: null, rolled: false, doubles: 0 };
  const res = isGameOver(next);
  if (res) return { ...next, result: res, phase: 'build' };
  const nxt = nextActive(next, next.turn);
  next = advanceRoundIfNeeded(next, nxt);
  next = { ...next, turn: nxt, phase: 'roll' };
  const res2 = isGameOver(next);
  if (res2) return { ...next, result: res2 };
  return next;
}

/** Restore the turn holder's phase after a debt is cleared. A state left in
 *  phase 'debt' with no debt refuses every action, stalling the game (#143). */
function leaveDebtPhase(s: LandgrabState): LandgrabState {
  if (s.phase !== 'debt' || s.debt) return s;
  return { ...s, phase: s.rolled ? 'build' : 'roll' };
}

function afterMoveResolution(s: LandgrabState): LandgrabState {
  let next = s;
  if (next.result) return next;
  if (next.phase === 'debt') return leaveDebtPhase(next);
  if (next.phase === 'buy' || next.phase === 'auction') return next;
  // if doubles and not jailed and not debt, player rolls again
  if (next.rolled && next.doubles > 0 && !next.jailed[next.turn]) {
    next = { ...next, phase: 'roll' };
    return next;
  }
  if (next.phase === 'roll' && next.rolled) {
    next = { ...next, phase: 'build' };
  }
  return next;
}

function buildProperty(s: LandgrabState, seat: SeatId, spaceId: number, quiet = false): LandgrabState {
  const err = canBuildOn(s, seat, spaceId);
  if (err) return s;
  const sp = BOARD[spaceId];
  const cost = houseCost(sp);
  const o = s.owned[spaceId]!;
  const owned = { ...s.owned, [spaceId]: { ...o, build: (o.build + 1) as BuildLevel } };
  let next = { ...s, owned, cash: { ...s.cash, [seat]: s.cash[seat] - cost } };
  if (!quiet) next = logMsg(next, `${seat} builds on ${sp.name}`);
  return next;
}

function sellBuilding(s: LandgrabState, seat: SeatId, spaceId: number, quiet = false): LandgrabState {
  const err = canSellOn(s, seat, spaceId);
  if (err) return s;
  const sp = BOARD[spaceId];
  const refund = Math.floor(houseCost(sp) / 2);
  const o = s.owned[spaceId]!;
  const owned = { ...s.owned, [spaceId]: { ...o, build: (o.build - 1) as BuildLevel } };
  let next = { ...s, owned, cash: { ...s.cash, [seat]: s.cash[seat] + refund } };
  if (!quiet) next = logMsg(next, `${seat} sells building on ${sp.name}`);
  return next;
}

function mortgageProperty(s: LandgrabState, seat: SeatId, spaceId: number, quiet = false): LandgrabState {
  const err = canMortgage(s, seat, spaceId);
  if (err) return s;
  const sp = BOARD[spaceId];
  const val = mortgageValue(sp);
  const o = s.owned[spaceId]!;
  const owned = { ...s.owned, [spaceId]: { ...o, mortgaged: true } };
  let next = { ...s, owned, cash: { ...s.cash, [seat]: s.cash[seat] + val } };
  if (!quiet) next = logMsg(next, `${seat} mortgages ${sp.name}`);
  return next;
}

function unmortgageProperty(s: LandgrabState, seat: SeatId, spaceId: number): LandgrabState {
  const err = canUnmortgage(s, seat, spaceId);
  if (err) return s;
  const sp = BOARD[spaceId];
  const cost = unmortgageCost(sp);
  const o = s.owned[spaceId]!;
  const owned = { ...s.owned, [spaceId]: { ...o, mortgaged: false } };
  let next = { ...s, owned, cash: { ...s.cash, [seat]: s.cash[seat] - cost } };
  next = logMsg(next, `${seat} unmortgages ${sp.name}`);
  return next;
}


function validTrade(s: LandgrabState, from: SeatId, offer: TradeOffer): string | null {
  if (s.bankrupt.includes(from) || s.bankrupt.includes(offer.to)) return 'Bankrupt player';
  if (from === offer.to) return 'Cannot trade with self';
  if (!activePlayers(s).includes(offer.to)) return 'Invalid recipient';
  if (offer.giveCash < 0 || offer.wantCash < 0) return 'Invalid cash';
  if (offer.giveCash > s.cash[from]) return 'Not enough cash';
  if (offer.wantCash > s.cash[offer.to]) return 'Recipient lacks cash';
  if (offer.giveJailCards < 0 || offer.wantJailCards < 0) return 'Invalid jail cards';
  if (offer.giveJailCards > (s.jailCards[from] ?? 0)) return 'Not enough jail cards';
  if (offer.wantJailCards > (s.jailCards[offer.to] ?? 0)) return 'Recipient lacks jail cards';
  const propsOk = (ids: number[], owner: SeatId) => ids.every(id => {
    const sp = BOARD[id]; const o = s.owned[id];
    return sp && isOwnable(sp) && o?.owner === owner && !(sp.kind === 'district' && groupHasBuildings(s, sp.group!)) && o.build === 0;
  });
  if (!propsOk(offer.giveProps, from)) return 'Invalid properties offered';
  if (!propsOk(offer.wantProps, offer.to)) return 'Invalid properties requested';
  const overlap = new Set(offer.giveProps);
  if (offer.wantProps.some(id => overlap.has(id))) return 'Overlapping properties';
  if (offer.giveProps.length + offer.wantProps.length + offer.giveCash + offer.wantCash + offer.giveJailCards + offer.wantJailCards === 0) return 'Empty offer';
  return null;
}

function applyTrade(s: LandgrabState, offer: TradeOffer): LandgrabState {
  let next = s;
  next = giveCash(next, offer.from, offer.to, offer.giveCash);
  next = giveCash(next, offer.to, offer.from, offer.wantCash);
  for (const id of offer.giveProps) next = transferProperty(next, id, offer.to);
  for (const id of offer.wantProps) next = transferProperty(next, id, offer.from);
  if (offer.giveJailCards) next = { ...next, jailCards: { ...next.jailCards, [offer.from]: next.jailCards[offer.from] - offer.giveJailCards, [offer.to]: (next.jailCards[offer.to] ?? 0) + offer.giveJailCards } };
  if (offer.wantJailCards) next = { ...next, jailCards: { ...next.jailCards, [offer.to]: next.jailCards[offer.to] - offer.wantJailCards, [offer.from]: (next.jailCards[offer.from] ?? 0) + offer.wantJailCards } };
  next = logMsg(next, `Trade completed between ${offer.from} and ${offer.to}`);
  return next;
}


function rollDice(random: () => number): [number, number] {
  return [1 + randInt(random, 6), 1 + randInt(random, 6)];
}

function handleRoll(s: LandgrabState, seat: SeatId, random: () => number): LandgrabState | string {
  if (s.phase !== 'roll') return 'Not roll phase';
  if (s.turn !== seat) return 'Not your turn';
  if (s.rolled && s.doubles === 0) return 'Already rolled';
  let next = s;
  // Jail handling
  if (next.jailed[seat]) {
    const dice = rollDice(random);
    next = { ...next, dice, rolled: true };
    if (dice[0] === dice[1]) {
      next = { ...next, jailed: { ...next.jailed, [seat]: false }, jailTurns: { ...next.jailTurns, [seat]: 0 }, doubles: 1 };
      next = logMsg(next, `${seat} rolls doubles to leave Tide Lock`);
      next = moveSeat(next, seat, dice[0] + dice[1], true, random);
      next = afterMoveResolution(next);
      return next;
    }
    const jt = (next.jailTurns[seat] ?? 0) + 1;
    if (jt >= MAX_JAIL_TURNS) {
      next = { ...next, jailTurns: { ...next.jailTurns, [seat]: jt } };
      next = logMsg(next, `${seat} must pay ${JAIL_FINE} to leave Tide Lock`);
      if ((next.cash[seat] ?? 0) < JAIL_FINE) {
        next = beginDebt(next, seat, 'bank', JAIL_FINE, 'Tide Lock fine');
        // after debt resolved, they will move with these dice; store dice
        next = { ...next, dice };
        return next;
      }
      next = giveCash(next, seat, 'bank', JAIL_FINE);
      next = { ...next, jailed: { ...next.jailed, [seat]: false }, jailTurns: { ...next.jailTurns, [seat]: 0 } };
      next = moveSeat(next, seat, dice[0] + dice[1], true, random);
      next = afterMoveResolution(next);
      return next;
    }
    next = { ...next, jailTurns: { ...next.jailTurns, [seat]: jt }, phase: 'build', doubles: 0 };
    next = logMsg(next, `${seat} stays in Tide Lock`);
    return next;
  }

  const dice = rollDice(random);
  const isDouble = dice[0] === dice[1];
  const doubles = isDouble ? next.doubles + 1 : 0;
  next = { ...next, dice, rolled: true, doubles };
  next = logMsg(next, `${seat} rolls ${dice[0]} + ${dice[1]}`);
  if (doubles >= MAX_DOUBLES) {
    next = logMsg(next, `${seat} rolled three doubles`);
    next = sendToJail(next, seat);
    next = { ...next, phase: 'build', rolled: true, doubles: 0 };
    return next;
  }
  next = moveSeat(next, seat, dice[0] + dice[1], true, random);
  next = afterMoveResolution(next);
  return next;
}


function resolveDebt(s: LandgrabState, random: () => number): LandgrabState {
  let next = s;
  const debt = next.debt;
  if (!debt) return next;
  const { debtor, creditor, amount } = debt;
  if (next.bankrupt.includes(debtor)) return leaveDebtPhase({ ...next, debt: null });
  if ((next.cash[debtor] ?? 0) >= amount) {
    next = giveCash(next, debtor, creditor === 'bank' ? 'bank' : creditor, amount);
    next = { ...next, debt: null };
    next = logMsg(next, `${debtor} pays debt`);
    // resume: if debtor was jailed awaiting fine roll, they should move after paying
    if (next.jailed[debtor] && next.dice) {
      // The stored dice are never doubles (doubles escape Tide Lock inline),
      // so no extra roll is owed here.
      next = { ...next, jailed: { ...next.jailed, [debtor]: false }, jailTurns: { ...next.jailTurns, [debtor]: 0 }, doubles: 0 };
      const d = next.dice;
      if (d) next = moveSeat(next, debtor, d[0] + d[1], true, random);
      next = afterMoveResolution(next);
      return next;
    }
    // if debt occurred during pending buy? unlikely; return to build
    if (next.turn === debtor) next = { ...next, phase: next.rolled ? 'build' : 'roll' };
    next = afterMoveResolution(next);
    return next;
  }
  // can't pay - try liquidation
  next = liquidateForDebt(next, debtor);
  if ((next.cash[debtor] ?? 0) >= amount) {
    return resolveDebt(next, random);
  }
  // bankruptcy
  const wasTurn = next.turn === debtor;
  next = declareBankruptcy(next, debtor, creditor);
  const res = isGameOver(next);
  if (res) return { ...next, result: res };
  if (wasTurn) {
    // if they were in middle of turn, end turn to next active
    next = { ...next, debt: null, phase: 'build', turn: debtor };
    next = endTurn(next);
  } else {
    next = leaveDebtPhase({ ...next, debt: null });
  }
  return next;
}


function createInitialState(seats: SeatId[], config: { rounds: number }, random: () => number): LandgrabState {
  const order = [...seats];
  const cash = Object.fromEntries(order.map(p => [p, START_CASH]));
  const pos = Object.fromEntries(order.map(p => [p, 0]));
  const jailed = Object.fromEntries(order.map(p => [p, false]));
  const jailTurns = Object.fromEntries(order.map(p => [p, 0]));
  const jailCards = Object.fromEntries(order.map(p => [p, 0]));
  const decks = initialDecks(random);
  return {
    config,
    order,
    cash,
    pos,
    jailed,
    jailTurns,
    jailCards,
    doubles: 0,
    owned: {},
    bankrupt: [],
    phase: 'roll',
    turn: order[0],
    dice: null,
    pendingSpace: null,
    auction: null,
    trade: null,
    debt: null,
    rolled: false,
    round: 1,
    turnCount: 0,
    startSeat: order[0],
    ...decks,
    log: [],
    result: null,
  };
}

function parseConfig(raw: unknown): { rounds: number } {
  const r = raw as { rounds?: unknown } | null;
  const rounds = typeof r?.rounds === 'number' && Number.isInteger(r.rounds) && r.rounds >= 5 && r.rounds <= 60 ? r.rounds : 20;
  return { rounds };
}


function isActiveSeat(s: LandgrabState, seat: SeatId): boolean {
  return s.order.includes(seat) && !s.bankrupt.includes(seat);
}

function requireTurn(s: LandgrabState, seat: SeatId): string | null {
  if (!isActiveSeat(s, seat)) return 'Not in game';
  if (s.result) return 'Game over';
  if (s.turn !== seat) return 'Not your turn';
  return null;
}

function applyAction(s: LandgrabState, seat: SeatId, raw: unknown, random: () => number): LandgrabState | string {
  if (s.result) return 'Game over';
  if (!isActiveSeat(s, seat)) return 'Not in game';
  const a = raw as LandgrabAction & { delta?: number };
  if (!a || typeof a !== 'object' || typeof (a as any).type !== 'string') return 'Bad action';
  switch (a.type) {
    case 'roll': {
      const err = requireTurn(s, seat); if (err) return err;
      return handleRoll(s, seat, random);
    }
    case 'pay-jail-fine': {
      const err = requireTurn(s, seat); if (err) return err;
      if (!s.jailed[seat] || s.phase !== 'roll') return 'Not in jail';
      if ((s.cash[seat] ?? 0) < JAIL_FINE) return beginDebt(s, seat, 'bank', JAIL_FINE, 'Tide Lock fine');
      let next = giveCash(s, seat, 'bank', JAIL_FINE);
      next = { ...next, jailed: { ...next.jailed, [seat]: false }, jailTurns: { ...next.jailTurns, [seat]: 0 } };
      next = logMsg(next, `${seat} pays ${JAIL_FINE} to leave Tide Lock`);
      return next; // still roll phase, rolled false
    }
    case 'use-jail-card': {
      const err = requireTurn(s, seat); if (err) return err;
      if (!s.jailed[seat] || s.phase !== 'roll') return 'Not in jail';
      if ((s.jailCards[seat] ?? 0) <= 0) return 'No jail card';
      // return card to a discard? we don't know which deck; discard to harbour by default if not tracked; simple: just decrement count.
      let next = { ...s, jailCards: { ...s.jailCards, [seat]: s.jailCards[seat] - 1 }, jailed: { ...s.jailed, [seat]: false }, jailTurns: { ...s.jailTurns, [seat]: 0 } };
      next = logMsg(next, `${seat} uses Get Out of Tide Lock Free`);
      return next;
    }
    case 'buy': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'buy' || s.pendingSpace == null) return 'Nothing to buy';
      const sp = BOARD[s.pendingSpace];
      const price = spacePrice(sp);
      if ((s.cash[seat] ?? 0) < price) return 'Not enough cash';
      let next = giveCash(s, seat, 'bank', price);
      next = { ...next, owned: { ...next.owned, [s.pendingSpace]: { owner: seat, mortgaged: false, build: 0 } }, pendingSpace: null, phase: 'build' };
      next = logMsg(next, `${seat} buys ${sp.name} for ${price}`);
      next = afterMoveResolution(next);
      return next;
    }
    case 'decline-buy': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'buy' || s.pendingSpace == null) return 'Nothing to decline';
      return startAuction(s, s.pendingSpace);
    }
    case 'bid': {
      if (s.phase !== 'auction' || !s.auction) return 'No auction';
      if (s.turn !== seat) return 'Not your turn';
      const delta = a.delta === 50 ? 50 : a.delta === 10 ? 10 : (a as any).amount === 50 ? 50 : (a as any).amount === 10 ? 10 : null;
      if (delta !== 10 && delta !== 50) return 'Bid must be +10 or +50';
      const cur = s.auction;
      const nextBid = cur.lastBid + delta;
      if ((s.cash[seat] ?? 0) < nextBid) return 'Not enough cash';
      const auction = { ...cur, bids: { ...cur.bids, [seat]: nextBid }, leader: seat, lastBid: nextBid };
      let next: LandgrabState = { ...s, auction };
      next = logMsg(next, `${seat} bids ${nextBid}`);
      const nb = auctionNextBidder(next);
      if (nb == null) {
        next = settleAuction(next);
        next = afterMoveResolution(next);
        return next;
      }
      next = { ...next, turn: nb };
      return next;
    }
    case 'pass-bid': {
      if (s.phase !== 'auction' || !s.auction) return 'No auction';
      if (s.turn !== seat) return 'Not your turn';
      const cur = s.auction;
      const auction = { ...cur, passed: [...cur.passed, seat] };
      let next: LandgrabState = { ...s, auction };
      next = logMsg(next, `${seat} passes`);
      const activeBidders = activePlayers(next).filter(p => !auction.passed.includes(p));
      if (activeBidders.length === 0 || (activeBidders.length === 1 && auction.leader === activeBidders[0])) {
        next = settleAuction(next);
        next = afterMoveResolution(next);
        return next;
      }
      const nb = auctionNextBidder(next);
      if (nb == null) {
        next = settleAuction(next);
        next = afterMoveResolution(next);
        return next;
      }
      next = { ...next, turn: nb };
      return next;
    }

    case 'build': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build') return 'Not build phase';
      if (typeof a.space !== 'number') return 'Bad space';
      const be = canBuildOn(s, seat, a.space);
      if (be) return be;
      return buildProperty(s, seat, a.space);
    }
    case 'sell': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build' && s.phase !== 'debt') return 'Cannot sell now';
      if (s.phase === 'debt' && s.debt?.debtor !== seat) return 'Not your debt';
      if (typeof a.space !== 'number') return 'Bad space';
      const se = canSellOn(s, seat, a.space);
      if (se) return se;
      let next = sellBuilding(s, seat, a.space);
      if (next.phase === 'debt') next = resolveDebt(next, random);
      return next;
    }
    case 'mortgage': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build' && s.phase !== 'debt') return 'Cannot mortgage now';
      if (s.phase === 'debt' && s.debt?.debtor !== seat) return 'Not your debt';
      if (typeof a.space !== 'number') return 'Bad space';
      const me = canMortgage(s, seat, a.space);
      if (me) return me;
      let next = mortgageProperty(s, seat, a.space);
      if (next.phase === 'debt') next = resolveDebt(next, random);
      return next;
    }
    case 'unmortgage': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build') return 'Not build phase';
      if (typeof a.space !== 'number') return 'Bad space';
      const ue = canUnmortgage(s, seat, a.space);
      if (ue) return ue;
      return unmortgageProperty(s, seat, a.space);
    }
    case 'offer': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build') return 'Not build phase';
      if (s.trade) return 'Trade pending';
      const offer: TradeOffer = {
        from: seat,
        to: a.to,
        giveProps: Array.isArray(a.giveProps) ? a.giveProps.filter((n): n is number => Number.isInteger(n)) : [],
        giveCash: Number.isInteger(a.giveCash) ? (a.giveCash as number) : 0,
        wantProps: Array.isArray(a.wantProps) ? a.wantProps.filter((n): n is number => Number.isInteger(n)) : [],
        wantCash: Number.isInteger(a.wantCash) ? (a.wantCash as number) : 0,
        giveJailCards: Number.isInteger(a.giveJailCards) ? (a.giveJailCards as number) : 0,
        wantJailCards: Number.isInteger(a.wantJailCards) ? (a.wantJailCards as number) : 0,
      };
      const te = validTrade(s, seat, offer);
      if (te) return te;
      let next: LandgrabState = { ...s, trade: offer, phase: 'trade', turn: offer.to };
      next = logMsg(next, `${seat} offers a trade to ${offer.to}`);
      return next;
    }
    case 'accept-trade': {
      if (s.phase !== 'trade' || !s.trade) return 'No trade';
      const trade = s.trade;
      if (s.turn !== seat || trade.to !== seat) return 'Not your trade';
      const te = validTrade({ ...s, phase: 'build', turn: trade.from }, trade.from, trade);
      if (te) return te;
      let next: LandgrabState = applyTrade({ ...s, phase: 'build', turn: trade.from }, trade);
      next = { ...next, trade: null };
      return next;
    }
    case 'decline-trade': {
      if (s.phase !== 'trade' || !s.trade) return 'No trade';
      const trade = s.trade;
      if (s.turn !== seat || trade.to !== seat) return 'Not your trade';
      let next: LandgrabState = { ...s, trade: null, phase: 'build', turn: trade.from };
      next = logMsg(next, `${seat} declines trade`);
      return next;
    }
    case 'pay-debt': {
      if (s.phase !== 'debt' || !s.debt) return 'No debt';
      if (s.debt.debtor !== seat) return 'Not your debt';
      if ((s.cash[seat] ?? 0) < s.debt.amount) return 'Not enough cash';
      return resolveDebt(s, random);
    }
    case 'bankrupt': {
      if (s.phase !== 'debt' || !s.debt) return 'No debt';
      if (s.debt.debtor !== seat) return 'Not your debt';
      let next = liquidateForDebt(s, seat);
      if ((next.cash[seat] ?? 0) >= next.debt!.amount) return resolveDebt(next, random);
      return resolveDebt({ ...next, cash: { ...next.cash, [seat]: 0 } }, random); // resolveDebt will bankrupt
    }
    case 'end-turn': {
      const err = requireTurn(s, seat); if (err) return err;
      if (s.phase !== 'build') return 'Cannot end turn now';
      if (!s.rolled) return 'Roll first';
      if (s.doubles > 0 && !s.jailed[seat]) return 'Roll again';
      return endTurn(s);
    }
    default:
      return 'Unknown action';
  }
}


function viewOf(s: LandgrabState, viewer: SeatId | null): LandgrabView {
  return {
    order: s.order,
    cash: { ...s.cash },
    pos: { ...s.pos },
    jailed: { ...s.jailed },
    jailTurns: { ...s.jailTurns },
    jailCards: { ...s.jailCards },
    owned: Object.fromEntries(Object.entries(s.owned).map(([k, v]) => [Number(k), { ...v }])),
    bankrupt: [...s.bankrupt],
    phase: s.phase,
    turn: s.turn,
    dice: s.dice ? [s.dice[0], s.dice[1]] : null,
    pendingSpace: s.pendingSpace,
    auction: s.auction ? { ...s.auction, bids: { ...s.auction.bids }, passed: [...s.auction.passed] } : null,
    trade: s.trade ? { ...s.trade, giveProps: [...s.trade.giveProps], wantProps: [...s.trade.wantProps] } : null,
    debt: s.debt ? { ...s.debt } : null,
    rolled: s.rolled,
    doubles: s.doubles,
    round: s.round,
    rounds: s.config.rounds,
    log: s.log.slice(-30),
    result: s.result,
    you: viewer && s.order.includes(viewer) ? viewer : null,
    board: BOARD,
    groups: GROUPS,
  };
}

function turnOf(s: LandgrabState): SeatId[] {
  if (s.result) return [];
  return [s.turn];
}


function autoBuyAffordable(s: LandgrabState, seat: SeatId): boolean {
  if (s.pendingSpace == null) return false;
  const sp = BOARD[s.pendingSpace];
  const price = spacePrice(sp);
  if ((s.cash[seat] ?? 0) < price) return false;
  // sensible: buy if leaves >= 50 reserve, or completes monopoly, or cheap
  const reserve = (s.cash[seat] ?? 0) - price;
  if (sp.kind === 'district') {
    const group = sp.group!;
    const ownedInGroup = groupCount(s, seat, group);
    if (ownedInGroup === 1) return true; // completes monopoly
    if (reserve >= 50) return true;
    return false;
  }
  return reserve >= 50;
}

function timeoutAction(s: LandgrabState, seat: SeatId, random: () => number): LandgrabState {
  if (s.result) return s;
  if (s.turn !== seat) return s;
  // Debt: liquidate then bankrupt if needed
  if (s.phase === 'debt' && s.debt?.debtor === seat) {
    let next = liquidateForDebt(s, seat);
    if ((next.cash[seat] ?? 0) >= (next.debt?.amount ?? 0)) return resolveDebt(next, random);
    // force bankruptcy
    next = { ...next, cash: { ...next.cash, [seat]: Math.min(next.cash[seat] ?? 0, 0) } };
    // declareBankruptcy expects s.cash[debtor] maybe; easier: set cash 0 and resolve via declare path
    next = { ...next, cash: { ...next.cash, [seat]: 0 } };
    const debt = next.debt!;
    next = declareBankruptcy(next, seat, debt.creditor);
    const res = isGameOver(next);
    if (res) return { ...next, result: res };
    // end turn if was debtor's turn
    next = { ...next, phase: 'build', turn: seat };
    return endTurn(next);
  }
  if (s.phase === 'auction') {
    const r = applyAction(s, seat, { type: 'pass-bid' }, random);
    return typeof r === 'string' ? s : r;
  }
  if (s.phase === 'trade') {
    const r = applyAction(s, seat, { type: 'decline-trade' }, random);
    return typeof r === 'string' ? s : r;
  }
  if (s.phase === 'buy') {
    const buy = autoBuyAffordable(s, seat);
    const r = applyAction(s, seat, { type: buy ? 'buy' : 'decline-buy' }, random);
    return typeof r === 'string' ? s : r;
  }
  if (s.phase === 'roll') {
    if (s.jailed[seat] && (s.jailCards[seat] ?? 0) > 0) {
      const r1 = applyAction(s, seat, { type: 'use-jail-card' }, random);
      if (typeof r1 !== 'string') { const r2 = applyAction(r1, seat, { type: 'roll' }, random); return typeof r2 === 'string' ? r1 : r2; }
    }
    if (s.jailed[seat] && (s.cash[seat] ?? 0) >= JAIL_FINE && (s.jailTurns[seat] ?? 0) >= MAX_JAIL_TURNS - 1) {
      // likely forced next; paying is fine
    }
    const r = applyAction(s, seat, { type: 'roll' }, random);
    let next = typeof r === 'string' ? s : r;
    // if landed on buy, handle it
    if (next.phase === 'buy' && next.turn === seat) next = timeoutAction(next, seat, random);
    if (next.phase === 'build' && next.turn === seat && next.rolled && next.doubles === 0) next = timeoutAction(next, seat, random);
    return next;
  }
  if (s.phase === 'build') {
    // auto-end turn (no building/trading on timeout)
    if (!s.rolled) {
      const r = applyAction(s, seat, { type: 'roll' }, random);
      let next = typeof r === 'string' ? s : r;
      if (next.phase === 'buy' && next.turn === seat) next = timeoutAction(next, seat, random);
      if (next.phase === 'build' && next.turn === seat) {
        const e = applyAction(next, seat, { type: 'end-turn' }, random);
        return typeof e === 'string' ? next : e;
      }
      return next;
    }
    const r = applyAction(s, seat, { type: 'end-turn' }, random);
    return typeof r === 'string' ? s : r;
  }
  return s;
}


export const landgrabBase: GameModule<LandgrabState, { rounds: number }> = {
  id: 'landgrab',
  name: 'Landgrab',
  description: 'Buy, build, trade, and auction your way across Port Briar. Bankrupt your rivals or finish richest after 20 rounds.',
  howToPlay: {
    goal: 'Own the most valuable portfolio when the game ends: by bankrupting everyone else, or by having the highest net worth after the final round.',
    sections: [
      { title: 'Moving and buying', points: [
        'Roll two dice and move around Port Briar. Landing on an unowned property lets you buy it; decline and it goes to auction.',
        'Passing Start collects 200. Rolling doubles gives another roll, but three doubles in a row sends you to Tide Lock.',
      ]},
      { title: 'Rent and building', points: [
        "Landing on another player's property pays rent. Owning a full district doubles unimproved rent and lets you build cottages and a lodge.",
        'Build evenly across a district. Sell buildings or mortgage properties to raise cash.',
      ]},
      { title: 'Auctions, trades, and debt', points: [
        'Auctions go clockwise with +10/+50 bids or pass; passing is final for that auction.',
        'You may offer a trade on your build phase. The recipient gets the turn to accept or decline; timeouts auto-decline.',
        'If you cannot pay a debt, sell buildings and mortgage. If you still cannot pay, you go bankrupt.',
      ]},
    ],
  },
  seats: SEATS.map((id) => ({ id, label: String(id).charAt(0).toUpperCase() + String(id).slice(1) })),
  minPlayers: 2,
  defaultConfig: { rounds: 20 },
  parseConfig: parseConfig,
  describeConfig: (c) => `${c.rounds} rounds`,
  create(config, _now, ctx) {
    const use = ctx.seats.filter((s) => (SEATS as readonly string[]).includes(s));
    const order = (use.length >= 2 ? use : SEATS.slice(0, 2)) as SeatId[];
    return createInitialState(order, parseConfig(config), ctx.random);
  },
  act(state, seat, action, _now, ctx) {
    const r = applyAction(state, seat, action, ctx.random);
    return typeof r === 'string' ? { error: r } : { state: r };
  },
  turn: turnOf,
  waitingFor: turnOf,
  timeout(state, seat, _now, ctx) {
    return timeoutAction(state, seat, ctx.random);
  },
  tick: () => null,
  nextDeadline: () => null,
  result: (s) => s.result,
  view: (s, _now, viewer) => viewOf(s, viewer),
};

export const landgrab: GameModule<LandgrabState, { rounds: number }> = withHistory(landgrabBase, { keys: ['space', 'amount', 'delta', 'to', 'giveCash', 'wantCash', 'giveJailCards', 'wantJailCards', 'giveProps', 'wantProps'] });

// Helpers used by bots/tests.
export const __test = {
  createInitialState, applyAction, timeoutAction, rentFor, netWorth, isGameOver, canBuildOn, canSellOn, canMortgage, canUnmortgage,
  validTrade, applyTrade, settleAuction, startAuction, resolveDebt, liquidateForDebt, declareBankruptcy, placementResult, autoBuyAffordable,
  districtRent, ferryRent, utilityRent,
};
