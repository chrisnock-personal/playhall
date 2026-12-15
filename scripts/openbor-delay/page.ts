// In-browser side of the OpenBOR four-player delay test (#7, #174); measure.mts
// drives it. Joins the room's table channel, shows the game's screen share,
// sends the player's buttons as LiveKit data at 60 Hz, and times a button press
// until the picture changes on screen (requestVideoFrameCallback). It tells the
// engine's start menu from its log viewer by the colour of the bottom bar, so it
// needs the engine at its start menu with no game loaded.
import { Room, RoomEvent, Track, type RemoteTrackPublication } from 'livekit-client';

const GAME = /^openbor:/;
const TOPIC = 'openbor-input';
let room: Room;
let held: string[] = [];
const video = document.createElement('video');
video.muted = true;
video.autoplay = true;
video.playsInline = true;
video.width = 640;
video.height = 480;
document.body.appendChild(video);
const canvas = document.createElement('canvas');
canvas.width = 160;
canvas.height = 24;
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

type Seen = { state: 'menu' | 'log' | 'other'; now: number; expected: number; receive?: number; frames: number };
let latest: Seen = { state: 'other', now: 0, expected: 0, frames: 0 };
let waiter: ((s: Seen) => void) | null = null;
let waitFor: Seen['state'] | null = null;
let notBefore = 0;

// The menu's bottom bar is blue; the log viewer's bottom edge is grey.
function classify(): Seen['state'] {
  ctx.drawImage(video, 5, 452, 150, 18, 0, 0, 150, 18);
  const d = ctx.getImageData(0, 0, 150, 18).data;
  let r = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; b += d[i + 2]; }
  const n = d.length / 4;
  const diff = (b - r) / n;
  if (diff > 40) return 'menu';
  if (Math.abs(diff) < 15) return 'log';
  return 'other';
}

function onFrame(now: number, meta: VideoFrameCallbackMetadata & { receiveTime?: number }) {
  latest = { state: classify(), now, expected: meta.expectedDisplayTime, receive: meta.receiveTime, frames: latest.frames + 1 };
  if (waiter && waitFor === latest.state && now >= notBefore) { const w = waiter; waiter = null; w(latest); }
  video.requestVideoFrameCallback(onFrame);
}

function send(): void {
  void room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ buttons: held })), { reliable: false, topic: TOPIC });
}

function nextState(state: Seen['state'], from: number, timeoutMs: number): Promise<Seen | null> {
  return new Promise((resolve) => {
    waitFor = state; notBefore = from;
    const t = setTimeout(() => { waiter = null; resolve(null); }, timeoutMs);
    waiter = (s) => { clearTimeout(t); resolve(s); };
  });
}

let audioLevel: () => number = () => 0;
let audioSubscribed = false;

(window as any).start = async (url: string, token: string, listen: boolean) => {
  room = new Room({ adaptiveStream: false, dynacast: false });
  await room.connect(url, token, { autoSubscribe: false });
  const pick = () => {
    for (const p of room.remoteParticipants.values()) {
      if (!GAME.test(p.identity)) continue;
      for (const pub of p.trackPublications.values() as IterableIterator<RemoteTrackPublication>) {
        if (pub.source === Track.Source.ScreenShare || (listen && pub.source === Track.Source.ScreenShareAudio)) pub.setSubscribed(true);
      }
    }
  };
  room.on(RoomEvent.TrackPublished, pick);
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind === Track.Kind.Video) { track.attach(video); void video.play(); }
    if (track.kind === Track.Kind.Audio) {
      // Chrome only feeds a remote WebRTC track into Web Audio while a media
      // element plays it; volume 0, and the muted browser, keep the test quiet.
      const el = track.attach();
      el.volume = 0;
      document.body.appendChild(el);
      audioSubscribed = true;
      const ac = new AudioContext();
      const src = ac.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const an = ac.createAnalyser();
      an.fftSize = 2048;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      audioLevel = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); };
      void ac.resume();
    }
  });
  pick();
  video.requestVideoFrameCallback(onFrame);
  setInterval(send, 1000 / 60);
  return true;
};

(window as any).getStatus = () => ({ ...latest, w: video.videoWidth, h: video.videoHeight, audio: audioSubscribed });
(window as any).level = () => audioLevel();
(window as any).waitState = async (state: Seen['state'], timeoutMs: number) => !!(await nextState(state, performance.now(), timeoutMs));

// One trial: press `button`, time until the picture shows the log viewer.
(window as any).trial = async (button: string) => {
  if (latest.state !== 'menu') return { error: `not on the menu (${latest.state})` };
  const seen = nextState('log', 0, 2000);
  const t0 = performance.now();
  held = [button];
  send();
  setTimeout(() => { held = []; send(); }, 100);
  const s = await seen;
  if (!s) return { error: 'no change within 2 s' };
  return { shown: s.expected - t0, callback: s.now - t0, received: s.receive !== undefined ? s.receive - t0 : null };
};
