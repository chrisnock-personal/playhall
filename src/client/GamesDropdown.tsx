import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { GAME_CLIENTS } from './games';
import { HowToPlay } from './HowToPlay';
import type { GameInfo } from './useGames';
import {
  allGamesChoice, ALL_GAMES_CATEGORY, ALL_GAMES_ID, groupGames, highlightSegments, isGameLocked,
  PLAYER_FILTERS, pickerChoices, type PlayerFilter,
} from './gamePicker';

/** Searchable game picker, built on the ARIA combobox/listbox pattern so keyboard and
 *  screen-reader use work. New room (#129) uses it to choose a game to host. With `pickAll`
 *  (the Leaderboard, #132) it is a filter: a pinned "All games" choice, no selected-game card, no hint. */
export function GamesDropdown({ games, value, onChange, open, tierOf, onPractice, busy, pickAll }: {
  games: GameInfo[];
  value: string;
  onChange(id: string): void;
  /** Ladder mode: ids the player may host, or null when there is no ladder. */
  open: Set<string> | null;
  tierOf(id: string): number;
  onPractice?: (id: string) => void;
  busy?: boolean;
  /** Filter mode: label of the pinned choice whose id is `all`. */
  pickAll?: string;
}) {
  const all = useMemo(() => (pickAll ? allGamesChoice(pickAll) : null), [pickAll]);
  const uid = useId();
  const labelId = `${uid}-label`;
  const listId = `${uid}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<PlayerFilter>('all');
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);

  const shown = useMemo(() => pickerChoices(games, query, chip, all), [games, query, chip, all]);
  const groups = useMemo(() => groupGames(shown), [shown]);
  const selected = all && value === ALL_GAMES_ID ? all : games.find((g) => g.id === value);
  const locked = selected ? isGameLocked(selected, open) : false;
  const q = query.trim();

  useEffect(() => {
    if (!expanded) return;
    const at = shown.findIndex((g) => g.id === value);
    setActive(at < 0 ? 0 : at);
  }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    setExpanded(false);
    setQuery('');
    setActive(0);
  };

  const pick = (g: GameInfo) => {
    if (isGameLocked(g, open)) return;
    onChange(g.id);
    close();
    inputRef.current?.focus();
  };

  const move = (delta: number) => {
    setActive((i) => Math.max(0, Math.min(shown.length - 1, i + delta)));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!expanded) setExpanded(true); else move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!expanded) setExpanded(true); else move(-1); }
    else if (e.key === 'Home' && expanded) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && expanded) { e.preventDefault(); setActive(shown.length - 1); }
    else if (e.key === 'Enter' && expanded) { e.preventDefault(); if (shown[active]) pick(shown[active]); }
    else if (e.key === 'Escape' && expanded) { e.preventDefault(); close(); inputRef.current?.blur(); }
  };

  const activeId = expanded && shown[active] ? `${uid}-opt-${shown[active].id}` : undefined;
  const players = (g: GameInfo) => (g.minPlayers === g.seats.length
    ? `${g.seats.length}` : `${g.minPlayers}-${g.seats.length}`);

  const row = (g: GameInfo) => {
    const isLocked = isGameLocked(g, open);
    const tier = tierOf(g.id);
    const id = `${uid}-opt-${g.id}`;
    return (
      <div key={g.id} id={id} role="option" aria-selected={g.id === value} aria-disabled={isLocked}
        className={`game-option${isLocked ? ' locked' : ''}${shown[active]?.id === g.id ? ' active' : ''}`}
        onMouseDown={(e) => e.preventDefault()} onClick={() => pick(g)}>
        <span className="game-option-name">
          {isLocked && '🔒 '}
          {highlightSegments(g.name, q).map((part, i) => part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>)}
        </span>
        <span className="game-option-meta">{g === all ? `${games.length} games` : isLocked ? (tier ? `tier ${tier}` : 'not on your ladder') : `${players(g)} players`}</span>
        <span className="game-option-desc">
          {highlightSegments(g.description, q).map((part, i) => part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>)}
        </span>
      </div>
    );
  };

  return (
    <div className="field game-picker" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) close();
    }}>
      <span id={labelId}>Game</span>
      <div className="combo">
        <input ref={inputRef} className="combo-input" type="text" role="combobox" value={query}
          onChange={(e) => { setQuery(e.target.value); setExpanded(true); }}
          onFocus={() => setExpanded(true)} onKeyDown={onKeyDown}
          aria-expanded={expanded} aria-controls={listId} aria-activedescendant={activeId}
          aria-autocomplete="list" aria-labelledby={labelId} autoComplete="off"
          placeholder={selected ? `Selected: ${selected.name} (type to search)` : 'Search games…'} />
        <span className="combo-icon" aria-hidden="true">⌕</span>
        <span className="combo-count" aria-live="polite">{expanded ? `${shown.length} of ${games.length + (all ? 1 : 0)}` : ''}</span>
        {expanded && (
          <>
            <div className="game-filters" role="group" aria-label="Filter games by player count">
              {PLAYER_FILTERS.map((f) => (
                <button key={f.id} type="button" className={`chip${chip === f.id ? ' on' : ''}`}
                  aria-pressed={chip === f.id} onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { setChip(f.id); setActive(0); }}>{f.label}</button>
              ))}
            </div>
            <div id={listId} className="game-listbox" role="listbox" aria-labelledby={labelId}>
              {shown.length === 0
                ? <p className="empty">No game matches “{query}”. Try a shorter word, or clear the player-count filter.</p>
                : q
                  ? shown.map(row)
                  : groups.map((group) => (
                    <div key={group.category} role="group" aria-label={group.category}>
                      {group.category !== ALL_GAMES_CATEGORY && <div className="game-group-label" aria-hidden="true">{group.category}</div>}
                      {group.games.map(row)}
                    </div>
                  ))}
            </div>
          </>
        )}
      </div>
      {selected && !all && (
        <div className="game-selected-card">
          <strong>{locked ? '🔒 ' : ''}{selected.name}</strong>
          <span>{selected.description}</span>
          <span className="muted">{players(selected)} players{(selected.tags ?? []).length ? ` · ${selected.tags!.join(', ')}` : ''}</span>
          {locked && <span className="muted">{tierOf(selected.id) ? `On your ladder at tier ${tierOf(selected.id)}.` : 'Not on your ladder.'}</span>}
          {selected.howToPlay && (
            <details className="rules-peek">
              <summary>How to play {selected.name}</summary>
              <HowToPlay rules={selected.howToPlay} pictures={GAME_CLIENTS[selected.id]?.rulesPictures} />
            </details>
          )}
          {selected.bots && !locked && onPractice && (
            <button type="button" className="btn small learn-btn" disabled={busy} onClick={() => onPractice(selected.id)}>
              Learn by playing: a practice game with a coach
            </button>
          )}
        </div>
      )}
      {!all && <p className="hint">Shared games from your PC and web-game plug-ins come in later phases.</p>}
    </div>
  );
}
