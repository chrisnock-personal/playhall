// Voice and video in a room, through LiveKit. Each Playhall room has two
// channels matching the open chats: the table and the gallery. A team game can
// add a private, audio-only channel for each side. The server decides who may
// listen, talk and send their camera (and changes it live when a game starts
// or ends); this hook joins one channel, plays everyone else, and sends your
// microphone and, when you switch it on, your camera.
//
// Video: players' cameras go to the table (their seat cards), watchers' to the
// gallery (the gallery strip, when the host allows it). So you can see both,
// while you're in one channel's voice the hook also opens a second, video-only
// connection to the other channel when you may see it. Video is only fetched
// for tiles actually on screen (watch()), at a modest size, with simulcast.
//
// The camera table: its board camera is a device in the table channel (an
// identity starting "camera:"). So that everyone who may see the table sees
// the board without joining voice, view('table') also works while you're
// not in voice: a video-only connection, nothing sent.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Participant, RemoteTrack, RemoteTrackPublication, Room, Track as LkTrack } from 'livekit-client';
// Loaded on first use, so the app stays small for people who never join voice.
let lk: typeof import('livekit-client') | null = null;
const loadLiveKit = async () => (lk ??= await import('livekit-client'));
import { canPickSpeaker, chosen, constraints, DEVICE_LIST_WAIT_MS, listDevices, readDevicePrefs, withTimeout } from '../devices';
import { isTeamVoiceChannel, type Channel, type VoiceChannel } from '../../shared/protocol';

export interface VoicePerson { id: string; name: string; speaking: boolean; muted: boolean; you: boolean; volume: number }
export type VoiceMode = 'open' | 'ptt';

/** A camera that's on, in one channel. `track` is there once it's received
 *  (yours at once; someone else's after a tile asks for it with watch()). */
export interface VideoFeed { channel: VoiceChannel; id: string; you: boolean; track: LkTrack | undefined }

const MODE_KEY = 'playhall.voiceMode';
const readMode = (): VoiceMode => { try { return localStorage.getItem(MODE_KEY) === 'ptt' ? 'ptt' : 'open'; } catch { return 'open'; } };
const other = (c: Channel): Channel => (c === 'table' ? 'gallery' : 'table');
const key = (c: VoiceChannel, id: string) => `${c}|${id}`;
const emptySpeaking = (): Record<string, string[]> => ({ table: [], gallery: [] });
/** LiveKit's protocol number for the camera in a permission's source list. */
const CAMERA_SOURCE = 1;
const MICROPHONE_SOURCE = 2;
const SCREEN_SHARE_SOURCE = 3;
/** Joining voice gives up after this long with an error, instead of "Joining…" for ever (#158). */
const JOIN_TIMEOUT_MS = 20_000;
/** The camera table's board camera (see src/server/media.ts). */
export const isTableCamera = (id: string) => id.startsWith('camera:');
/** An OpenBOR game runner sending its picture and sound to the table (see
 *  src/server/openbor/publisher.ts): a device too, its picture a screen share. */
export const isGameStream = (id: string) => id.startsWith('openbor:');

export interface Voice {
  state: 'off' | 'joining' | 'on' | 'error';
  channel: VoiceChannel | null;
  canTalk: boolean;
  muted: boolean;
  /** The browser blocked sound until you click something. */
  needsClick: boolean;
  people: VoicePerson[];
  error: string | null;
  join(channel: VoiceChannel): Promise<void>;
  leave(): void;
  toggleMute(): Promise<void>;
  startAudio(): Promise<void>;
  /** Open mic (mute/unmute) or push to talk (hold Space or the mic button). */
  mode: VoiceMode;
  setMode(m: VoiceMode): void;
  talking: boolean;
  pushToTalk(down: boolean): void;
  /** Your own volume for one person, 0 to 1 (0 mutes them for you only). */
  setVolume(id: string, v: number): void;
  /** You may send your camera in the channel you're in. */
  canVideo: boolean;
  /** You may show your screen to the table (the host). */
  canShare: boolean;
  sharing: boolean;
  /** Start or stop sharing a window or tab (the browser asks which). */
  toggleScreen(): Promise<void>;
  /** Your camera is on. */
  camera: boolean;
  cameraBusy: boolean;
  toggleCamera(): Promise<void>;
  /** Cameras that are on (and a game's picture), in your channel and the one you're viewing. */
  feeds: VideoFeed[];
  /** Who's talking, per channel (for the ring on tiles). */
  speaking: Record<string, string[]>;
  /** Ask for someone's video while their tile is on screen; returns the "done" call. */
  watch(channel: VoiceChannel, id: string): () => void;
  /** Also show video from this other channel (null: none; team voice has none). */
  view(channel: VoiceChannel | null): void;
  /** Your microphone's track while it's published (for transcripts). */
  micTrack: MediaStreamTrack | null;
}

export function useVoice(code: string, sessionToken: string): Voice {
  const room = useRef<Room | null>(null);
  /** Bumped by every leave and every join: a join still running whose number
   *  isn't current any more has been given up on and must touch nothing (#162). */
  const joinGen = useRef(0);
  const viewRoom = useRef<Room | null>(null);
  const viewing = useRef<VoiceChannel | null>(null);
  const viewWanted = useRef<VoiceChannel | null>(null);
  const audio = useRef(new Map<string, HTMLMediaElement[]>());
  const wanted = useRef(new Map<string, number>());
  const [state, setState] = useState<Voice['state']>('off');
  const [channel, setChannel] = useState<VoiceChannel | null>(null);
  const channelRef = useRef<VoiceChannel | null>(null);
  const [canTalk, setCanTalk] = useState(false);
  const [canVideo, setCanVideo] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [camera, setCamera] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [muted, setMuted] = useState(true);
  const [needsClick, setNeedsClick] = useState(false);
  const [people, setPeople] = useState<VoicePerson[]>([]);
  const [feeds, setFeeds] = useState<VideoFeed[]>([]);
  const [speaking, setSpeaking] = useState<Record<string, string[]>>(() => emptySpeaking());
  const [error, setError] = useState<string | null>(null);
  const [mode, setModeState] = useState<VoiceMode>(readMode);
  const [talking, setTalking] = useState(false);
  const volumes = useRef(new Map<string, number>());
  const [micTrack, setMicTrack] = useState<MediaStreamTrack | null>(null);

  /** Subscribe to what's needed and nothing else: everyone's voice in your
   *  channel, and only the cameras whose tiles are on screen. */
  const reconcile = useCallback(() => {
    if (!lk) return;
    const { Track } = lk;
    const conns: [Room | null, VoiceChannel | null, boolean][] = [[room.current, channelRef.current, true], [viewRoom.current, viewing.current, false]];
    for (const [r, ch, main] of conns) {
      if (!r || !ch) continue;
      for (const p of r.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values() as IterableIterator<RemoteTrackPublication>) {
          const video = pub.source === Track.Source.Camera || pub.source === Track.Source.ScreenShare;
          const want = pub.kind === Track.Kind.Audio ? main
            : video && (wanted.current.get(key(ch, p.identity)) ?? 0) > 0;
          if (pub.isDesired !== want) pub.setSubscribed(want);
        }
      }
    }
  }, []);

  const refresh = useCallback(() => {
    const r = room.current;
    if (!lk || (!r && !viewRoom.current)) { setPeople([]); setFeeds([]); setSpeaking(emptySpeaking()); return; }
    const { Track } = lk;
    if (r) {
      // The table camera and a game are devices, not someone to talk to: not in the list.
      const all = ([r.localParticipant, ...r.remoteParticipants.values()] as Participant[]).filter((p) => !isTableCamera(p.identity) && !isGameStream(p.identity));
      setPeople(all.map((p) => ({
        id: p.identity, name: p.name || p.identity, speaking: p.isSpeaking, you: p === r.localParticipant,
        muted: !p.getTrackPublication(Track.Source.Microphone) || !!p.getTrackPublication(Track.Source.Microphone)?.isMuted,
        volume: volumes.current.get(p.identity) ?? 1,
      })));
      const perm = r.localParticipant.permissions;
      const sources = (perm?.canPublishSources ?? []) as number[];
      setCanTalk(!!perm?.canPublish && (sources.length === 0 || sources.includes(MICROPHONE_SOURCE)));
      setCanVideo(!!perm?.canPublish && (sources.length === 0 || sources.includes(CAMERA_SOURCE)));
      setCanShare(!!perm?.canPublish && sources.includes(SCREEN_SHARE_SOURCE));
      setSharing(r.localParticipant.isScreenShareEnabled);
      setMuted(!r.localParticipant.isMicrophoneEnabled);
      setCamera(r.localParticipant.isCameraEnabled);
    } else {
      setPeople([]);
    }
    const out: VideoFeed[] = [];
    const talk = emptySpeaking();
    for (const [conn, ch] of [[r, channelRef.current], [viewRoom.current, viewing.current]] as [Room | null, VoiceChannel | null][]) {
      if (!conn || !ch) continue;
      for (const p of [conn.localParticipant, ...conn.remoteParticipants.values()] as Participant[]) {
        const you = p === conn.localParticipant;
        if (you && conn !== r) continue; // the view connection never sends
        if (p.isSpeaking) talk[ch].push(p.identity);
        // A shared screen replaces the camera tile while it's on (games and people alike).
        const shot = p.getTrackPublication(Track.Source.ScreenShare);
        const cam = shot && !shot.isMuted ? shot : isGameStream(p.identity) ? undefined : p.getTrackPublication(Track.Source.Camera);
        if (cam && !cam.isMuted) out.push({ channel: ch, id: p.identity, you, track: cam.track });
      }
    }
    setFeeds(out);
    setSpeaking(talk);
    setMicTrack(r?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null);
  }, []);

  /** Events that change who's there, what they send, or what we receive. */
  const listen = useCallback((r: Room) => {
    if (!lk) return;
    const { RoomEvent } = lk;
    const update = () => { reconcile(); refresh(); };
    for (const ev of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ActiveSpeakersChanged,
      RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed,
      RoomEvent.ParticipantPermissionsChanged]) r.on(ev, update);
  }, [reconcile, refresh]);

  const tokenFor = useCallback(async (ch: VoiceChannel) => {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/media/${ch}`, { method: 'POST', headers: { authorization: `Bearer ${sessionToken}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Voice isn’t available');
    return data.token as string;
  }, [code, sessionToken]);

  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

  const closeView = useCallback(() => {
    const v = viewRoom.current;
    viewRoom.current = null;
    viewing.current = null;
    void v?.disconnect();
  }, []);

  // Without voice (room.current null) this is the only connection: the
  // camera table's board for someone not in voice.
  const openView = useCallback(async (ch: VoiceChannel) => {
    // Side voice is audio only: there's no second camera view to open.
    if (isTeamVoiceChannel(ch) || viewing.current === ch || channelRef.current === ch) return;
    closeView();
    viewing.current = ch;
    try {
      const token = await tokenFor(ch);
      const { Room, RoomEvent } = await loadLiveKit();
      if (viewing.current !== ch || channelRef.current === ch) { if (viewing.current === ch) viewing.current = null; return; }
      const v = new Room({ adaptiveStream: true, dynacast: true });
      viewRoom.current = v;
      listen(v);
      v.on(RoomEvent.Disconnected, () => {
        if (viewRoom.current !== v) return;
        viewRoom.current = null; viewing.current = null; refresh();
        // Dropped by the network (not by the rules): try again shortly.
        setTimeout(() => { const w = viewWanted.current; if (w && !viewing.current && channelRef.current !== w) void openView(w); }, 3000);
      });
      await v.connect(url(), token, { autoSubscribe: false });
      if (viewRoom.current !== v) { void v.disconnect(); return; }
      reconcile(); refresh();
    } catch {
      // Not allowed to see that channel right now (the server said no): no video from it.
      if (viewing.current === ch) { viewRoom.current = null; viewing.current = null; }
      refresh();
    }
  }, [closeView, tokenFor, listen, reconcile, refresh]);

  const view = useCallback((ch: VoiceChannel | null) => {
    viewWanted.current = ch;
    if (!ch) { if (viewing.current) { closeView(); refresh(); } return; }
    if (viewing.current !== ch) void openView(ch);
  }, [closeView, openView, refresh]);

  /** Leave voice. `reopen`: then show the video you'd asked to see (the
   *  camera table's board) on its own; not when joining another channel. */
  const drop = useCallback((reopen: boolean) => {
    joinGen.current++;
    const r = room.current;
    room.current = null;
    channelRef.current = null;
    void r?.disconnect();
    closeView();
    for (const els of audio.current.values()) els.forEach((e) => e.remove());
    audio.current.clear();
    setState('off'); setChannel(null); setPeople([]); setFeeds([]); setSpeaking(emptySpeaking());
    setMuted(true); setCamera(false); setNeedsClick(false); setMicTrack(null);
    const w = viewWanted.current;
    if (reopen && w) void openView(w);
  }, [closeView, openView]);
  const leave = useCallback(() => drop(true), [drop]);

  const join = useCallback(async (ch: VoiceChannel) => {
    drop(false);
    const gen = joinGen.current;
    // Switching channel, leaving or closing the room while this join is still
    // on its way makes it stale: it must not take over room.current, show an
    // error, or leave() the newer join (#162).
    const stale = () => joinGen.current !== gen;
    setState('joining'); setError(null); setChannel(ch);
    let made: Room | null = null;
    try {
      const token = await tokenFor(ch);
      const { Room, RoomEvent, Track, VideoPresets } = await loadLiveKit();
      if (stale()) return;
      const r = made = new Room({
        adaptiveStream: true, dynacast: true,
        // Seat cards and gallery tiles are small: 640x360 is plenty, with a
        // 320x180 layer for the smallest tiles and slow connections.
        videoCaptureDefaults: { resolution: VideoPresets.h360.resolution },
        publishDefaults: { simulcast: true, videoEncoding: VideoPresets.h360.encoding, videoSimulcastLayers: [VideoPresets.h180] },
      });
      room.current = r;
      channelRef.current = ch;
      r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, p) => {
        if (track.kind !== Track.Kind.Audio) return;
        const v = volumes.current.get(p.identity);
        if (v !== undefined) (p as unknown as { setVolume(v: number): void }).setVolume(v);
        const el = track.attach();
        el.dataset.voice = p.identity;
        document.body.appendChild(el);
        audio.current.set(track.sid ?? p.identity, [...(audio.current.get(track.sid ?? p.identity) ?? []), el]);
      });
      r.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => { if (track.kind === Track.Kind.Audio) track.detach().forEach((e) => e.remove()); });
      r.on(RoomEvent.AudioPlaybackStatusChanged, () => setNeedsClick(!r.canPlaybackAudio));
      r.on(RoomEvent.Disconnected, () => { if (room.current === r) leave(); });
      // The rules changed (the game started, the host turned watcher video
      // off): stop a camera you may no longer send.
      r.on(RoomEvent.ParticipantPermissionsChanged, (_prev, p) => {
        if (p && p !== r.localParticipant) return;
        const perm = r.localParticipant.permissions;
        const sources = (perm?.canPublishSources ?? []) as number[];
        const allowed = !!perm?.canPublish && (sources.length === 0 || sources.includes(CAMERA_SOURCE));
        const cam = r.localParticipant.getTrackPublication(Track.Source.Camera);
        if (!allowed && cam?.track) void r.localParticipant.unpublishTrack(cam.track, true).catch(() => {}).then(refresh);
        // The same for a screen share, when the host's share right is taken away.
        const shareAllowed = !!perm?.canPublish && sources.includes(SCREEN_SHARE_SOURCE);
        const shot = r.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (!shareAllowed && shot?.track) void r.localParticipant.unpublishTrack(shot.track, true).catch(() => {}).then(refresh);
      });
      listen(r);

      // Nothing is received until asked for (reconcile): voice at once, video per tile.
      // A connection that never settles (no route to the media server, say)
      // ends in an error you can see and retry, not "Joining…" for ever (#158).
      await withTimeout(r.connect(url(), token, { autoSubscribe: false }), JOIN_TIMEOUT_MS, 'Couldn’t connect to voice. Check your network and try again.');
      if (stale()) return;
      reconcile();
      const devices = await listDevices(DEVICE_LIST_WAIT_MS).catch(() => null);
      if (stale()) return;
      const prefs = readDevicePrefs();
      const out = devices ? chosen('audiooutput', devices.audiooutput, prefs) : undefined;
      if (out && canPickSpeaker()) await withTimeout(r.switchActiveDevice('audiooutput', out), DEVICE_LIST_WAIT_MS, 'speaker').catch(() => {});
      if (stale()) return;
      // You join muted, camera off (the plan for phase 2): one click on each to start.
      setNeedsClick(!r.canPlaybackAudio);
      setState('on');
      refresh();
      if (viewWanted.current && viewWanted.current !== ch) void openView(viewWanted.current);
    } catch (e) {
      // A join given up on (its connect() rejects with "Client initiated
      // disconnect" when the switch disconnects it, or its timeout fires
      // later): make sure it's closed, and leave the newer join alone.
      if (stale()) { void made?.disconnect(); return; }
      leave();
      setState('error');
      setError((e as Error).name === 'NotAllowedError' ? 'The browser didn’t allow the microphone' : (e as Error).message);
    }
  }, [drop, leave, tokenFor, listen, reconcile, refresh, openView]);

  const toggleMute = useCallback(async () => {
    const r = room.current;
    if (!r || !r.localParticipant.permissions?.canPublish) return;
    const on = r.localParticipant.isMicrophoneEnabled;
    const devices = await listDevices(DEVICE_LIST_WAIT_MS).catch(() => null);
    await r.localParticipant.setMicrophoneEnabled(!on, on ? undefined : constraints('audio', readDevicePrefs(), devices?.audioinput) as object);
    refresh();
  }, [refresh]);

  const toggleScreen = useCallback(async () => {
    const r = room.current;
    if (!r || !lk || cameraBusy) return;
    setCameraBusy(true); setError(null);
    try {
      await r.localParticipant.setScreenShareEnabled(!r.localParticipant.isScreenShareEnabled);
    } catch (e) {
      // Cancelling the browser's picker is not an error to show.
      const name = (e as Error).name;
      if (name !== 'NotAllowedError') setError((e as Error).message);
    } finally {
      setCameraBusy(false);
      refresh();
    }
  }, [cameraBusy, refresh]);

  const toggleCamera = useCallback(async () => {
    const r = room.current;
    if (!r || !lk || cameraBusy) return;
    const on = r.localParticipant.isCameraEnabled;
    setCameraBusy(true); setError(null);
    try {
      if (on) await r.localParticipant.setCameraEnabled(false);
      else {
        // The camera chosen in Settings; the size is ours (small tiles).
        const devices = await listDevices(DEVICE_LIST_WAIT_MS).catch(() => null);
        const c = constraints('video', readDevicePrefs(), devices?.videoinput);
        const deviceId = typeof c === 'object' ? c.deviceId : undefined;
        await r.localParticipant.setCameraEnabled(true, { deviceId, resolution: lk.VideoPresets.h360.resolution });
      }
    } catch (e) {
      const name = (e as Error).name;
      setError(name === 'NotAllowedError' ? 'The browser didn’t allow the camera'
        : name === 'NotReadableError' ? 'The camera couldn’t be opened. Is another app using it?'
          : name === 'NotFoundError' ? 'No camera found' : (e as Error).message);
    } finally {
      setCameraBusy(false);
      refresh();
    }
  }, [cameraBusy, refresh]);

  const watch = useCallback((ch: VoiceChannel, id: string) => {
    const k = key(ch, id);
    wanted.current.set(k, (wanted.current.get(k) ?? 0) + 1);
    reconcile();
    return () => {
      const n = (wanted.current.get(k) ?? 1) - 1;
      if (n > 0) wanted.current.set(k, n); else wanted.current.delete(k);
      reconcile();
    };
  }, [reconcile]);

  const startAudio = useCallback(async () => { await room.current?.startAudio(); setNeedsClick(false); }, []);

  const setMode = useCallback((m: VoiceMode) => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* not remembered */ }
    // Switching to push to talk starts muted.
    const r = room.current;
    if (m === 'ptt' && r?.localParticipant.isMicrophoneEnabled) void r.localParticipant.setMicrophoneEnabled(false).then(refresh);
  }, [refresh]);

  const pushToTalk = useCallback((down: boolean) => {
    const r = room.current;
    if (!r || !r.localParticipant.permissions?.canPublish) return;
    setTalking(down);
    void (async () => {
      const devices = down ? await listDevices(DEVICE_LIST_WAIT_MS).catch(() => null) : null;
      await r.localParticipant.setMicrophoneEnabled(down, down ? constraints('audio', readDevicePrefs(), devices?.audioinput) as object : undefined);
      refresh();
    })();
  }, [refresh]);

  const setVolume = useCallback((id: string, v: number) => {
    volumes.current.set(id, v);
    const p = room.current?.remoteParticipants.get(id);
    p?.setVolume(v);
    refresh();
  }, [refresh]);

  // Push to talk: hold Space, unless you're typing somewhere. A layout effect,
  // so Space works from the moment the push-to-talk button shows: a passive
  // effect can run a frame or more later, and a Space pressed in between was
  // lost (the CI voice test hit this on a busy runner).
  useLayoutEffect(() => {
    if (mode !== 'ptt' || state !== 'on') return;
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !e.repeat && !typing(e)) { e.preventDefault(); pushToTalk(true); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space' && !typing(e)) { e.preventDefault(); pushToTalk(false); } };
    const blur = () => pushToTalk(false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [mode, state, pushToTalk]);

  useEffect(() => () => { viewWanted.current = null; drop(false); }, [drop]);

  return {
    state, channel, canTalk, muted, needsClick, people, error, join, leave, toggleMute, startAudio, mode, setMode, talking, pushToTalk, setVolume,
    canVideo, canShare, sharing, toggleScreen, camera, cameraBusy, toggleCamera, feeds, speaking, watch, view, micTrack,
  };
}

/** Which other open channel's video you may see while in voice (from your
 *  rights). A private side channel has no camera view. */
export function viewChannel(voiceChannel: VoiceChannel | null, media: Record<Channel, { listen: boolean }>): Channel | null {
  if (!voiceChannel || isTeamVoiceChannel(voiceChannel)) return null;
  const o = other(voiceChannel);
  return media[o].listen ? o : null;
}
