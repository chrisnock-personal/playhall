import type { BotLevel } from '../bots';
import type { SeatId } from '../game';
import { slip } from './bot.levels';
import {
  type LandgrabView, type Space,
  houseCost, isOwnable, spacePrice, unmortgageCost,
} from './landgrab';

function ownable(space: Space | undefined): space is Space {
  return !!space && isOwnable(space);
}

function groupSpaces(v: LandgrabView, groupId: string): Space[] {
  return v.board.filter((s) => s.group === groupId);
}

function ownerCountInGroup(v: LandgrabView, seat: SeatId, groupId: string): number {
  return groupSpaces(v, groupId).filter((s) => v.owned[s.id]?.owner === seat).length;
}

function ownsGroup(v: LandgrabView, seat: SeatId, groupId: string): boolean {
  const g = groupSpaces(v, groupId);
  return g.length > 0 && g.every((s) => v.owned[s.id]?.owner === seat);
}

function wouldComplete(v: LandgrabView, seat: SeatId, spaceId: number): boolean {
  const sp = v.board[spaceId];
  if (!sp?.group || sp.kind !== 'district') return false;
  const g = groupSpaces(v, sp.group);
  const mine = g.filter((s) => v.owned[s.id]?.owner === seat).length;
  return mine === g.length - 1 && !v.owned[spaceId];
}

function wantToBuy(v: LandgrabView, seat: SeatId, spaceId: number, level: BotLevel): boolean {
  const sp = v.board[spaceId];
  if (!ownable(sp)) return false;
  const price = spacePrice(sp);
  const cash = v.cash[seat] ?? 0;
  if (cash < price) return false;
  const reserve = level === 'strong' ? 50 : level === 'gentle' ? 120 : 80;
  if (sp.kind === 'district') {
    if (wouldComplete(v, seat, spaceId)) return true;
    const g = groupSpaces(v, sp.group!);
    const othersOwn = g.some((s) => { const o = v.owned[s.id]; return o && o.owner !== seat; });
    if (othersOwn && level === 'strong') return cash - price >= 30; // block/deny
    return cash - price >= reserve;
  }
  if (sp.kind === 'ferry') return cash - price >= reserve || ownerCountInGroup(v, seat, 'ferries') >= 1;
  if (sp.kind === 'utility') return cash - price >= reserve + 40;
  return cash - price >= reserve;
}

function buildCandidates(v: LandgrabView, seat: SeatId): number[] {
  const out: number[] = [];
  for (const sp of v.board) {
    if (sp.kind !== 'district' || !sp.group) continue;
    const o = v.owned[sp.id];
    if (!o || o.owner !== seat || o.mortgaged || o.build >= 4) continue;
    if (!ownsGroup(v, seat, sp.group)) continue;
    if (groupSpaces(v, sp.group).some((s) => v.owned[s.id]?.mortgaged)) continue;
    const builds = groupSpaces(v, sp.group).map((s) => v.owned[s.id]?.build ?? 0);
    if (o.build > Math.min(...builds)) continue;
    if ((v.cash[seat] ?? 0) < houseCost(sp)) continue;
    out.push(sp.id);
  }
  out.sort((a, b) => {
    const sa = v.board[a], sb = v.board[b];
    return houseCost(sa) - houseCost(sb) || a - b;
  });
  return out;
}

function sellCandidates(v: LandgrabView, seat: SeatId): number[] {
  const out: number[] = [];
  for (const sp of v.board) {
    if (sp.kind !== 'district') continue;
    const o = v.owned[sp.id];
    if (!o || o.owner !== seat || o.build <= 0) continue;
    const builds = groupSpaces(v, sp.group!).map((s) => v.owned[s.id]?.build ?? 0);
    if (o.build < Math.max(...builds)) continue;
    out.push(sp.id);
  }
  out.sort((a, b) => houseCost(v.board[a]) - houseCost(v.board[b]) || a - b);
  return out;
}

function mortgageCandidates(v: LandgrabView, seat: SeatId): number[] {
  return v.board.filter((sp) => {
    const o = v.owned[sp.id];
    if (!o || o.owner !== seat || o.mortgaged || !isOwnable(sp)) return false;
    if (sp.kind === 'district' && groupSpaces(v, sp.group!).some((s) => (v.owned[s.id]?.build ?? 0) > 0)) return false;
    return true;
  }).sort((a, b) => spacePrice(a) - spacePrice(b) || a.id - b.id).map((s) => s.id);
}

function unmortgageCandidates(v: LandgrabView, seat: SeatId): number[] {
  return v.board.filter((sp) => {
    const o = v.owned[sp.id];
    return !!o && o.owner === seat && o.mortgaged && (v.cash[seat] ?? 0) >= unmortgageCost(sp);
  }).sort((a, b) => spacePrice(b) - spacePrice(a) || a.id - b.id).map((s) => s.id);
}

function tradeOffer(v: LandgrabView, seat: SeatId, random: () => number, level: BotLevel): unknown | null {
  if (v.trade) return null;
  if (level === 'gentle' && random() < 0.5) return null;
  // Simple, deterministic-ish by scan: try to complete a monopoly by offering cash/property to a player holding the missing deed.
  for (const sp of v.board) {
    if (sp.kind !== 'district' || !sp.group) continue;
    const g = groupSpaces(v, sp.group);
    const mine = g.filter((s) => v.owned[s.id]?.owner === seat);
    if (mine.length !== g.length - 1) continue;
    const missing = g.find((s) => v.owned[s.id]?.owner && v.owned[s.id]!.owner !== seat);
    if (!missing) continue;
    const owner = v.owned[missing.id]!.owner;
    if (v.bankrupt.includes(owner)) continue;
    if (groupSpaces(v, sp.group).some((s) => (v.owned[s.id]?.build ?? 0) > 0)) continue;
    const fair = Math.floor(spacePrice(missing) * (level === 'strong' ? 1.2 : 1.5));
    const cash = v.cash[seat] ?? 0;
    if (cash >= fair + 80) return { type: 'offer', to: owner, wantProps: [missing.id], giveCash: fair };
    // offer a non-group property of similar value
    const giveProp = v.board.find((s) => {
      const o = v.owned[s.id];
      return o?.owner === seat && !o.mortgaged && isOwnable(s) && s.group !== sp.group && !(s.kind === 'district' && groupSpaces(v, s.group!).some((x) => (v.owned[x.id]?.build ?? 0) > 0)) && spacePrice(s) >= Math.floor(spacePrice(missing) * 0.7);
    });
    if (giveProp) return { type: 'offer', to: owner, wantProps: [missing.id], giveProps: [giveProp.id] };
  }
  return null;
}

function debtAction(v: LandgrabView, seat: SeatId): unknown {
  const debt = v.debt;
  if (!debt) return { type: 'bankrupt' };
  const cash = v.cash[seat] ?? 0;
  if (cash >= debt.amount) return { type: 'pay-debt' };
  for (const id of sellCandidates(v, seat)) return { type: 'sell', space: id };
  for (const id of mortgageCandidates(v, seat)) return { type: 'mortgage', space: id };
  return { type: 'bankrupt' };
}

export function landgrabBot(view: unknown, seat: SeatId, random: () => number, _words?: unknown, level: BotLevel = 'fair'): unknown {
  const v = view as LandgrabView;
  if (v.result) return { type: 'end-turn' };
  if (v.turn !== seat) return { type: 'end-turn' };

  if (v.phase === 'debt') return debtAction(v, seat);

  if (v.phase === 'trade' && v.trade?.to === seat) {
    const t = v.trade;
    // accept if it gives us a monopoly completion or clearly favorable cash
    const givesMonopoly = t.wantProps.length === 0 && t.giveProps.some((id) => wouldComplete({ ...v, owned: { ...v.owned, [id]: { owner: seat, mortgaged: false, build: 0 } } } as LandgrabView, seat, id));
    let giveValue = t.giveCash + t.giveProps.reduce((n, id) => n + spacePrice(v.board[id]), 0);
    let wantValue = t.wantCash + t.wantProps.reduce((n, id) => n + spacePrice(v.board[id]), 0);
    // value monopoly completion highly
    for (const id of t.giveProps) if (v.board[id].kind === 'district' && wouldComplete(v, seat, id)) giveValue += 200;
    for (const id of t.wantProps) if (v.board[id].kind === 'district') {
      const sp = v.board[id];
      const g = groupSpaces(v, sp.group!);
      if (g.every((s) => s.id === id || v.owned[s.id]?.owner === seat)) wantValue += 250; // breaking our monopoly
    }
    const accept = givesMonopoly || giveValue >= wantValue * (level === 'gentle' ? 0.9 : level === 'strong' ? 1.15 : 1.05);
    if (level === 'gentle' && slip(level, random, 0.2)) return { type: accept ? 'decline-trade' : 'accept-trade' };
    return { type: accept ? 'accept-trade' : 'decline-trade' };
  }

  if (v.phase === 'auction' && v.auction) {
    const sp = v.board[v.auction.space];
    const nextBid = v.auction.lastBid + 10;
    const cash = v.cash[seat] ?? 0;
    const max = Math.floor(cash - (level === 'strong' ? 40 : 80));
    const want = wantToBuy(v, seat, sp.id, level) || (level === 'strong' && v.board[sp.id].kind === 'district' && wouldComplete({ ...v, owned: { ...v.owned } }, seat, sp.id));
    if (!want || nextBid > max) return { type: 'pass-bid' };
    const cap = Math.min(max, Math.floor(spacePrice(sp) * (level === 'strong' ? 1.3 : 1.1)));
    if (nextBid > cap) return { type: 'pass-bid' };
    const delta = nextBid + 50 <= cap && level !== 'gentle' && random() < 0.35 ? 50 : 10;
    if (level === 'gentle' && slip(level, random, 0.25)) return { type: 'pass-bid' };
    return { type: 'bid', delta };
  }

  if (v.phase === 'buy' && v.pendingSpace != null) {
    const buy = wantToBuy(v, seat, v.pendingSpace, level);
    // A slip is a poor choice, not an illegal one: it can't buy what it can't pay for.
    const affordable = (v.cash[seat] ?? 0) >= spacePrice(v.board[v.pendingSpace]);
    if (level === 'gentle' && affordable && slip(level, random, 0.2)) return { type: buy ? 'decline-buy' : 'buy' };
    return { type: buy ? 'buy' : 'decline-buy' };
  }

  if (v.phase === 'roll') {
    if (v.jailed[seat]) {
      if ((v.jailCards[seat] ?? 0) > 0 && (level !== 'gentle' || random() < 0.7)) return { type: 'use-jail-card' };
      const jt = v.jailTurns[seat] ?? 0;
      if (jt >= 2 && (v.cash[seat] ?? 0) >= 50) return { type: 'pay-jail-fine' };
      if (level === 'strong' && (v.cash[seat] ?? 0) >= 50 && jt >= 1) return { type: 'pay-jail-fine' };
    }
    return { type: 'roll' };
  }

  // build phase
  const um = unmortgageCandidates(v, seat);
  if (um.length && (v.cash[seat] ?? 0) > (level === 'strong' ? 120 : 220)) return { type: 'unmortgage', space: um[0] };
  const bc = buildCandidates(v, seat);
  if (bc.length && (v.cash[seat] ?? 0) - houseCost(v.board[bc[0]]) >= (level === 'strong' ? 60 : 120)) {
    if (!(level === 'gentle' && slip(level, random, 0.3))) return { type: 'build', space: bc[0] };
  }
  const offer = tradeOffer(v, seat, random, level);
  if (offer && !v.trade && random() < (level === 'strong' ? 0.35 : 0.2)) return offer;
  if (v.rolled && v.doubles === 0) return { type: 'end-turn' };
  if (!v.rolled) return { type: 'roll' };
  return { type: 'end-turn' };
}
