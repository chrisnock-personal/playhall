// Opt-in browser notification for your turn (#194). Off by default. It shows
// one notification when it becomes your turn and the tab is hidden, and
// closes it when the turn ends, the tab is shown again, or you leave the room.
// Works only while the page is open (no push when it is closed).
import { useEffect, useRef } from 'react';
import type { RoomSnapshot } from '../../shared/protocol';
import { becameMyTurn } from '../kit/cues';

const KEY = 'playhall.turnNotify';

/** Is the choice on? Stored in this browser only. */
export function turnNotifyOn(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function setTurnNotifyOn(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage blocked: stays off */ }
}

/** Can this browser show notifications at all? */
export function turnNotifySupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/** Should this snapshot change show a notification? Pure, so it can be tested.
 *  Needs: the choice on, permission granted, the tab hidden, and the change
 *  into your turn (never for watchers). */
export function shouldNotifyTurn(a: {
  prev: RoomSnapshot | null; next: RoomSnapshot; enabled: boolean; permission: string; hidden: boolean;
}): boolean {
  if (!a.prev || !a.enabled || a.permission !== 'granted' || !a.hidden) return false;
  if (a.prev.room.code !== a.next.room.code) return false;
  return becameMyTurn(a.prev, a.next);
}

/** Your turn is still on (the notification should stay up). */
function stillMyTurn(snap: RoomSnapshot): boolean {
  const seat = snap.you.seat;
  return !!seat && snap.game.status === 'playing' && snap.game.turnSeats.includes(seat);
}

/** Shows and closes the turn notification as snapshots arrive. */
export function useTurnNotification(snap: RoomSnapshot): void {
  const prev = useRef<RoomSnapshot | null>(null);
  const live = useRef<Notification | null>(null);

  const close = () => { live.current?.close(); live.current = null; };

  useEffect(() => {
    const before = prev.current;
    prev.current = snap;
    if (!stillMyTurn(snap)) { close(); return; }
    const notifiable = turnNotifySupported() && shouldNotifyTurn({
      prev: before, next: snap, enabled: turnNotifyOn(),
      permission: Notification.permission, hidden: document.hidden,
    });
    if (!notifiable) return;
    try {
      close();
      const n = new Notification('Your turn', { body: `${snap.room.gameName ?? 'Playhall'}: tap to go to the game`, tag: snap.room.code });
      n.onclick = () => { window.focus(); n.close(); };
      live.current = n;
    } catch { /* notifications not available here: stay quiet */ }
  }, [snap]);

  useEffect(() => {
    const onVisible = () => { if (!document.hidden) close(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); close(); };
  }, []);
}
