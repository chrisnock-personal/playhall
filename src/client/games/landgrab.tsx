import { useMemo, useState } from 'react';
import type { GameClient, StageProps } from './types';
import { COLOURS, Die, GameActions, Pawn } from '../kit/kit';
import { isOwnable, spacePrice, type LandgrabView } from '../../shared/games/landgrab';
import './landgrab.css';

function Board({ v, onPick }: { v: LandgrabView; onPick: (id: number) => void }) {
  // Render 24 spaces as a simple track: top row 7, right 5, bottom 7, left 5 (24)
  const top = [0,1,2,3,4,5,6];
  const right = [7,8,9,10,11];
  const bottom = [12,13,14,15,16,17,18].reverse();
  const left = [19,20,21,22,23].reverse();
  const cell = (id: number) => {
    const sp = v.board[id];
    const o = v.owned[id];
    const owner = o?.owner ?? null;
    const here = v.order.filter((p) => !v.bankrupt.includes(p) && v.pos[p] === id);
    return (
      <button key={id} className={`lg-space lg-${sp.kind}${v.pendingSpace === id ? ' lg-pending' : ''}`} onClick={() => onPick(id)} title={sp.name}>
        <div className="lg-space-name">{sp.name}</div>
        {sp.group && <div className="lg-group" data-group={sp.group} />}
        <div className="lg-space-meta">
          {owner ? <span className="lg-owner" style={{ color: (COLOURS[owner] ?? COLOURS[v.order.indexOf(owner) % 6])?.fill ?? "#888" }}>● {owner}{o?.mortgaged ? ' M' : ''}{o?.build ? ` b${o.build}` : ''}</span> : isOwnable(sp) ? <span className="lg-price">{spacePrice(sp)}</span> : null}
        </div>
        <div className="lg-tokens">
          {here.map((p) => <Pawn key={p} colour={p as any} size={14} />)}
        </div>
      </button>
    );
  };
  return (
    <div className="lg-board">
      <div className="lg-row lg-top">{top.map(cell)}</div>
      <div className="lg-mid">
        <div className="lg-col lg-left">{left.map(cell)}</div>
        <div className="lg-center">
          <div className="lg-title">Port Briar</div>
          <div className="lg-sub">Round {v.round}/{v.rounds} · {v.phase}</div>
          {v.dice && <div className="lg-dice"><Die value={v.dice[0]} /><Die value={v.dice[1]} /></div>}
          {v.result && <div className="lg-result">{v.result.reason}{v.result.winner ? ` — ${v.result.winner} wins` : ''}</div>}
        </div>
        <div className="lg-col lg-right">{right.map(cell)}</div>
      </div>
      <div className="lg-row lg-bottom">{bottom.map(cell)}</div>
    </div>
  );
}

/** Before the first game there's no view yet: show who's in, and Start. */
function Stage(props: StageProps) {
  const { snap, send } = props;
  const v = snap.game.view as LandgrabView | null;
  if (!v) {
    return (
      <div className="lg-stage">
        <div className="lg-main">
          <div className="lg-players">
            {snap.seats.filter((s) => s.userId).map((s, i) => (
              <div key={s.id} className="lg-player">
                <span className="lg-dot" style={{ background: (COLOURS[s.id] ?? COLOURS[i % 6])?.fill ?? '#888' }} />
                <span className="lg-pname">{s.name}</span>
              </div>
            ))}
          </div>
          <div className="lg-muted">Port Briar is waiting for players. Sit down, then the host starts the game.</div>
          <GameActions snap={snap} send={send} minPlayers={2} />
        </div>
      </div>
    );
  }
  return <Table {...props} v={v} />;
}

function Table({ snap, send, v }: StageProps & { v: LandgrabView }) {
  const you = snap.you?.seat ?? v.you;
  const [selected, setSelected] = useState<number | null>(null);
  const [tradeTo, setTradeTo] = useState<string>('');
  const [giveCash, setGiveCash] = useState(0);
  const [wantCash, setWantCash] = useState(0);
  const [giveProp, setGiveProp] = useState('');
  const [wantProp, setWantProp] = useState('');

  const myTurn = !!you && v.turn === you && !v.result;
  const canAct = myTurn;
  const mine = useMemo(() => v.board.filter((s) => v.owned[s.id]?.owner === you), [v, you]);
  const others = v.order.filter((p) => p !== you && !v.bankrupt.includes(p));

  const act = (action: unknown) => send({ t: 'act', action });

  const selectedSpace = selected != null ? v.board[selected] : null;
  const selectedOwned = selected != null ? v.owned[selected] : null;

  return (
    <div className="lg-stage">
      <div className="lg-main">
        <div className="lg-players">
          {v.order.map((seat, i) => (
            <div key={seat} className={`lg-player${v.turn === seat && !v.result ? ' lg-active' : ''}${v.bankrupt.includes(seat) ? ' lg-out' : ''}`}>
              <span className="lg-dot" style={{ background: (COLOURS[seat] ?? COLOURS[i % 6])?.fill ?? "#888" }} />
              <span className="lg-pname">{snap.seats.find(s => s.id === seat)?.name ?? seat}</span>
              <span className="lg-cash">${v.cash[seat] ?? 0}</span>
              {v.jailed[seat] ? <span className="lg-tag">jail</span> : null}
            </div>
          ))}
        </div>
        <Board v={v} onPick={(id) => setSelected(id)} />
        {/* No resign: Landgrab has no resign move (going bankrupt is the way out). */}
        <GameActions snap={snap} send={send} minPlayers={2} resign={false} />
        <div className="lg-log">
          {v.log.slice(-8).map((e, i) => <div key={i} className="lg-log-line">{e.text}</div>)}
        </div>
      </div>
      <div className="lg-side">
        <div className="lg-panel">
          <h3>Actions</h3>
          {!you && <div className="lg-muted">Watching</div>}
          {v.phase === 'roll' && canAct && <div className="lg-actions">
            <button className="lg-btn primary" onClick={() => act({ type: 'roll' })}>Roll</button>
            {v.jailed[you!] ? <button className="lg-btn" onClick={() => act({ type: 'pay-jail-fine' })}>Pay $50</button> : null}
            {(v.jailCards[you!] ?? 0) > 0 && v.jailed[you!] ? <button className="lg-btn" onClick={() => act({ type: 'use-jail-card' })}>Use jail card</button> : null}
          </div>}
          {v.phase === 'buy' && canAct && v.pendingSpace != null && <div className="lg-actions">
            <button className="lg-btn primary" onClick={() => act({ type: 'buy' })}>Buy {v.board[v.pendingSpace].name}</button>
            <button className="lg-btn" onClick={() => act({ type: 'decline-buy' })}>Decline (auction)</button>
          </div>}
          {v.phase === 'auction' && canAct && v.auction && <div className="lg-actions">
            <button className="lg-btn primary" onClick={() => act({ type: 'bid', delta: 10 })}>Bid +10 (${v.auction.lastBid + 10})</button>
            <button className="lg-btn" onClick={() => act({ type: 'bid', delta: 50 })}>Bid +50 (${v.auction.lastBid + 50})</button>
            <button className="lg-btn" onClick={() => act({ type: 'pass-bid' })}>Pass</button>
          </div>}
          {v.phase === 'build' && canAct && <div className="lg-actions">
            {!v.rolled ? <button className="lg-btn primary" onClick={() => act({ type: 'roll' })}>Roll</button> : null}
            {v.rolled && v.doubles === 0 ? <button className="lg-btn primary" onClick={() => act({ type: 'end-turn' })}>End turn</button> : null}
          </div>}
          {v.phase === 'trade' && v.trade && you === v.trade.to && <div className="lg-actions">
            <button className="lg-btn primary" onClick={() => act({ type: 'accept-trade' })}>Accept trade</button>
            <button className="lg-btn" onClick={() => act({ type: 'decline-trade' })}>Decline</button>
          </div>}
          {v.phase === 'debt' && canAct && v.debt && <div>
            <div className="lg-muted">Debt ${v.debt.amount} to {v.debt.creditor} ({v.debt.reason})</div>
            <div className="lg-actions">
              <button className="lg-btn primary" onClick={() => act({ type: 'pay-debt' })}>Pay debt</button>
              <button className="lg-btn" onClick={() => act({ type: 'bankrupt' })}>Bankrupt</button>
            </div>
          </div>}
        </div>

        <div className="lg-panel">
          <h3>Selected</h3>
          {selectedSpace ? (
            <div>
              <div><strong>{selectedSpace.name}</strong> <span className="lg-muted">{selectedSpace.kind}</span></div>
              {selectedOwned && <div className="lg-muted">Owner: {selectedOwned.owner}{selectedOwned.mortgaged ? ' (mortgaged)' : ''}{selectedOwned.build ? ` build ${selectedOwned.build}` : ''}</div>}
              {canAct && v.phase === 'build' && selectedOwned?.owner === you && (
                <div className="lg-actions">
                  <button className="lg-btn" onClick={() => act({ type: 'build', space: selected! })}>Build</button>
                  <button className="lg-btn" onClick={() => act({ type: 'sell', space: selected! })}>Sell</button>
                  <button className="lg-btn" onClick={() => act({ type: 'mortgage', space: selected! })}>Mortgage</button>
                  <button className="lg-btn" onClick={() => act({ type: 'unmortgage', space: selected! })}>Unmortgage</button>
                </div>
              )}
              {canAct && v.phase === 'debt' && v.debt?.debtor === you && selectedOwned?.owner === you && (
                <div className="lg-actions">
                  <button className="lg-btn" onClick={() => act({ type: 'sell', space: selected! })}>Sell</button>
                  <button className="lg-btn" onClick={() => act({ type: 'mortgage', space: selected! })}>Mortgage</button>
                </div>
              )}
            </div>
          ) : <div className="lg-muted">Click a space</div>}
        </div>

        <div className="lg-panel">
          <h3>Trade</h3>
          {v.trade ? (
            <div className="lg-trade">
              <div><strong>{v.trade.from}</strong> → <strong>{v.trade.to}</strong></div>
              <div className="lg-muted">Give: {v.trade.giveCash ? `$${v.trade.giveCash} ` : ''}{v.trade.giveProps.map(id => v.board[id].name).join(', ')}</div>
              <div className="lg-muted">Want: {v.trade.wantCash ? `$${v.trade.wantCash} ` : ''}{v.trade.wantProps.map(id => v.board[id].name).join(', ')}</div>
            </div>
          ) : canAct && v.phase === 'build' ? (
            <div className="lg-trade-form">
              <label>To <select value={tradeTo} onChange={(e) => setTradeTo(e.target.value)}><option value="">Pick player</option>{others.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
              <label>Give cash <input type="number" min={0} value={giveCash} onChange={(e) => setGiveCash(Number(e.target.value)||0)} /></label>
              <label>Want cash <input type="number" min={0} value={wantCash} onChange={(e) => setWantCash(Number(e.target.value)||0)} /></label>
              <label>Give prop <select value={giveProp} onChange={(e) => setGiveProp(e.target.value)}><option value="">None</option>{mine.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}</select></label>
              <label>Want prop <select value={wantProp} onChange={(e) => setWantProp(e.target.value)}><option value="">None</option>{v.board.filter(s => v.owned[s.id] && v.owned[s.id].owner !== you && !v.bankrupt.includes(v.owned[s.id].owner)).map(s => <option key={s.id} value={String(s.id)}>{s.name} ({v.owned[s.id].owner})</option>)}</select></label>
              <button className="lg-btn" disabled={!tradeTo} onClick={() => act({ type: 'offer', to: tradeTo, giveCash, wantCash, giveProps: giveProp ? [Number(giveProp)] : [], wantProps: wantProp ? [Number(wantProp)] : [] })}>Offer trade</button>
            </div>
          ) : <div className="lg-muted">No active trade</div>}
        </div>
      </div>
    </div>
  );
}

function ConfigPicker({ value, onChange, disabled }: { value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const v = (value ?? {}) as { rounds?: number };
  const rounds = typeof v.rounds === 'number' ? v.rounds : 20;
  return (
    <label>Rounds
      <select disabled={disabled} value={rounds} onChange={(e) => onChange({ rounds: Number(e.target.value) })}>
        {[10, 15, 20, 30, 40].map((n) => <option key={n} value={n}>{n} rounds</option>)}
      </select>
    </label>
  );
}

export const landgrabClient: GameClient = {
  id: 'landgrab',
  Stage,
  ConfigPicker,
};
