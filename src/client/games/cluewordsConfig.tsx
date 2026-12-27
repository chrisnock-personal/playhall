// Clue Words (#110): the host's own words live in the room settings. This
// picker is kept apart from the board so it can be rendered in a test without
// loading the game's CSS.

import { useEffect, useRef, useState } from 'react';
import { CUSTOM_MAX, type ClueWordsConfig } from '../../shared/games/cluewords';

/** Settings are parsed words on the way back from the room, but can still be
 *  the text the host typed while the settings message is in flight. */
export const customWordsText = (value: unknown): string => {
  const custom = (value as Partial<ClueWordsConfig> | null)?.custom;
  return Array.isArray(custom) ? custom.join('\n') : typeof custom === 'string' ? custom : '';
};

/** While the host is typing in a word box, keep what they typed. The room's
 *  copy is only shown once the box is left (it is sent on blur, not per key). */
export const syncedDraft = (draft: string, fromRoom: string, focused: boolean): string =>
  focused ? draft : fromRoom;

export function ClueWordsConfigPicker({ value, onChange, disabled }: {
  value: unknown; onChange(v: unknown): void; disabled?: boolean;
}) {
  const current = (value ?? {}) as Partial<ClueWordsConfig>;
  const [custom, setCustom] = useState(() => customWordsText(value));
  const focused = useRef(false);
  useEffect(() => { setCustom((d) => syncedDraft(d, customWordsText(value), focused.current)); }, [current.custom]);
  return (
    <>
      <p className="hint">Four players in two teams: Amber & Violet (Sun) against Teal & Rose (Moon). One clue-giver on each side sees the key; the other two guess. Family word list, 5×5 board. No bots or model players yet.</p>
      <label className="check"><input type="checkbox" disabled={disabled} checked={!!current.picture}
        onChange={(e) => onChange({ ...current, picture: e.target.checked })} /> Picture cards (word labels hidden)</label>
      <label className="field"><span>Your own words (optional)</span>
        <textarea value={custom} disabled={disabled} maxLength={2000} rows={3} placeholder="One word per line, or separated by commas"
          onFocus={() => { focused.current = true; }}
          onChange={(e) => setCustom(e.target.value)}
          onBlur={() => { focused.current = false; onChange({ ...current, custom }); }} />
        <span className="hint">Added to the built-in list, up to {CUSTOM_MAX} words. Duplicates and invalid words are ignored. In picture mode, words without a card get a fallback picture.</span>
      </label>
    </>
  );
}
