# OpenBOR rooms (planned phase)

Asked for on 2026-11-15: a room where the server runs OpenBOR, the host picks
which mod to play, the game is streamed to everyone in the room, and up to
four players control their characters from their own browsers.

[OpenBOR](https://github.com/DCurrent/openbor) is a 2D side-scrolling engine
for beat 'em ups (and shooters and platformers). It's BSD-3-Clause, written in
C on SDL2, builds on Linux, takes up to four players, and loads games as `.pak`
mods. That makes it a good fit: it's open, small, and its games are naturally
couch co-op.

## How it fits Playhall

It's the same shape as phase 3 (sharing a game from your PC), with the server
as the host's PC. So it uses the same pieces:

| Piece | Phase 3 (a host's PC) | OpenBOR (the server) |
|---|---|---|
| Room, seats as controller slots, watchers, chat | Shared | Shared |
| Video and sound to the room | Host browser or app → LiveKit | Server container → LiveKit |
| Input from players | Data channel → host app → virtual controllers | Data channel → server → the game |
| Who runs the game | The host's PC | A container per room on the server |

Building OpenBOR first would prove the streaming and input path without the
hardest parts of phase 3 (a Windows driver, an installer, someone else's
network). I'd do it before phase 3.

## The pieces

**A runner per room.** Starting an OpenBOR room starts one container
(`playhall-openbor`, from our own image): OpenBOR built for Linux, a virtual
display (Xvfb), a null audio sink (PulseAudio/PipeWire), and a small Playhall
agent. The controller starts and stops runners over the podman API socket (as
Parley's health page reads containers today), with CPU and memory limits and a
cap on runners at once. Stopping the room or an idle timeout removes the
runner.

**Video and sound out.** OpenBOR games run at small sizes (320×240 to
960×540). The agent captures the virtual screen at its native size and 60 fps
with GStreamer (`ximagesrc`/`pulsesrc` → H.264 + Opus) and publishes into the
room's LiveKit session as a participant called "the game". The browser scales
it up with crisp pixel edges. At these sizes the CPU encodes easily; the PC's
NVENC is a later option.

**Input in.** Each seat is a player slot (P1-P4). The browser reads the
player's gamepad (Gamepad API) or keyboard, sends the button state 60 times a
second on the LiveKit data channel, tagged with their room token; the agent
checks the sender is seated in that slot and turns it into input for the game.
Two ways to do that, to try in a spike:
- **Keyboard injection** (XTest into the virtual display): OpenBOR's per-player
  key bindings, set in its config. No special permissions; the safe default.
- **Virtual gamepads** (uinput): truer analogue and more buttons, but the
  container needs `/dev/uinput`.

**Nothing is supplied (user, 2026-11-15).** The Playhall repo, its images and
its releases contain no OpenBOR games and no OpenBOR engine. Playhall only
provides the mechanism; the people running it bring both.

**The engine: the admin fetches it.** OpenBOR is BSD-3-Clause, which would let
us redistribute it, but Playhall doesn't by default. Instead the admin's
console has an **OpenBOR** page:
- **Download OpenBOR**: fetches a Linux build from the official releases
  (github.com/DCurrent/openbor), shows the version and its licence, checks it
  against a SHA-256 the admin can see, and stores it on a volume. The admin
  clicks to accept the licence first.
- **Or upload your own build**, for an admin who compiles it themselves.
- The runner image (`playhall-openbor`) contains only the parts to run it
  (Xvfb, audio, GStreamer, the Playhall agent) and mounts the engine from
  that volume. With no engine installed, OpenBOR rooms simply aren't offered.

**The games: users import them.** A game for OpenBOR is a `.pak` mod. Hosts
import mods into **their own library** (upload a `.pak`, give it a name,
picture and player count); a mod is only offered in that host's rooms. The
admin can also keep a **shared library** for everyone, turn importing off,
and set a size limit and a per-user quota. Before an upload, the importer
confirms they have the right to use the mod; most OpenBOR mods are fan games
using other people's characters, so the responsibility is theirs and the docs
say so. Mods are checked to be a valid `.pak` (header and size) and are only
ever opened by the engine inside the runner container, never by the main
server. Save data stays per mod on the volume.

This needs an **admin role** in Playhall, which doesn't exist yet: the
accounts named in `ADMIN_USERNAMES` get an Admin page (OpenBOR engine, shared
mod library, import settings, later other admin tasks).

**In the room.** The stage is the stream (the remote-play mock-up, screen 4),
the side panel's game tab shows the four slots with each player's device and
latency, and the host can pause, restart the mod or stop the runner.
Watchers just watch.

## Points and stats

OpenBOR doesn't report winners, so these rooms are casual: no leaderboard
points. Session time per mod could go on a player's stats later.

## Risks and questions for a spike

- **Latency.** Capture → encode → SFU → browser and back should land around
  60-120 ms on a LAN; beat 'em ups tolerate that, fighting games less so.
  Measure it before building the UI.
- **OpenBOR headless.** Confirm the Linux build runs under Xvfb with SDL2 and
  sound, and that four sets of key bindings can be set from a config file
  (not only through its menus).
- **Resources.** One runner per room: measure CPU per stream to set the cap.
  The PC is also a gaming machine; the planned home server would host these
  better.
- **Mod rights.** Imported by users into their own libraries (or the admin's
  shared one); no public mod browsing or sharing between users.
- **The engine download.** Pin a release and its checksum; if the official
  releases stop offering a Linux build, the admin uploads their own.

## Depends on

Phase 2 (LiveKit in rooms, HTTPS). The input path and slot UI built here are
then reused by phase 3.

## Spike first (about a day)

1. Build or download OpenBOR outside the repo; run a mod we have the right to
   use under Xvfb in the runner container (nothing committed).
2. Stream it with GStreamer to a LiveKit room; watch it in a browser.
3. Send key presses from a second browser over a data channel; measure
   end-to-end latency with an on-screen timer.
4. Four players at once; CPU and memory per runner.

## Spike status (#7)

Code for the spike, behind `PLAYHALL_OPENBOR_SPIKE=1`, not wired into the server:

- `src/server/openbor/keymap.ts`: default keys for P1-P4 (no duplicates, each
  with an SDL scancode), input validation, key changes only (held keys aren't
  re-sent).
- `src/server/openbor/config.ts`: writes the four players' keys into the
  engine's saved settings (`Saves/bor.cfg`), touching only the key slots.
- `src/server/openbor/spike.ts`: the Xvfb, engine and xdotool commands, as
  argument lists (no shell), run from the engine's game folder.
- `src/server/openbor/stream.ts`: the GStreamer capture and encode command
  (H.264 and Opus over RTP on localhost). Not published yet.
- `npm run openbor:spike`: writes the bindings, starts Xvfb and `OPENBOR_BIN`
  (a local build, not in the repo), then reads `{"slot":1,"buttons":["attack"]}`
  lines on stdin and presses the keys on the virtual display.

### Confirmed on a real build

Build: OpenBOR v4.0 Build 7533, the official Linux AppImage from
github.com/DCurrent/openbor (release v7533). Kept outside the repo; nothing from
the engine or a game is committed.

- **Headless:** runs under Xvfb at 640×480×24 and draws its start screen. With
  streaming on, its sound goes to the runner's own null sink (see Streaming);
  without it, sound is off (`SDL_AUDIODRIVER=dummy`).
- **Launch arguments:** none needed. It reads its folders from the directory it
  starts in: `Paks/` (mods, `.pak` files), `Saves/` (settings), `Logs/`.
- **Config file:** `Saves/bor.cfg`, 324 bytes, version 0x00033748. The engine
  reads it at start and rewrites it on quit. Keys are stored as SDL scancodes
  (physical key numbers), e.g. Z = 29, Up = 82. Keys are at byte 40 plus 4 per
  button slot (13 slots per player).
- **Bindings written by the spike:** after a run the file held the scancodes the
  spike wrote (the runner stops the engine with a signal, not a menu quit, so
  this is what it looked like after an unclean stop).
- **Key injection:** xdotool keys reach the engine (`d` opened its log viewer).

### Still open

- **In-game bindings:** the engine's menus use fixed keys, so the bindings only
  show up inside a running game. That needs a mod we have the right to use; we
  don't have one yet.
- **Keypad keys (P3):** scancodes are from SDL's table; not yet tested in a game.
- **Engine saves for a mod:** we use `bor.cfg`, the name with no mod loaded. A
  mod may use its own save name.
- **Other builds:** the version (0x00033748) is from build 7533. The master
  source says 0x00033749, so another build needs its own check; the spike
  refuses a file with a different version.
- **Frame limit:** I tried a setting in the file to cap the frame rate; it did
  not lower CPU, so it is not used.

### Running it

1. Put a `.pak` mod in `Paks/` under `OPENBOR_GAME_DIR` (default: a folder in
   the OS temp directory).
2. Run the engine once in that folder so it creates `Saves/bor.cfg`.
3. `PLAYHALL_OPENBOR_SPIKE=1 OPENBOR_BIN=/path/to/OpenBOR npm run openbor:spike`,
   then send key lines on stdin.

Needs `Xvfb`, `xdotool` and `pactl` (PulseAudio or PipeWire) installed.
The engine is always started on X11 on the runner's own display: the runner sets
`SDL_VIDEODRIVER=x11` and `DISPLAY=<OPENBOR_DISPLAY>`, and removes `WAYLAND_DISPLAY`
and `WAYLAND_SOCKET` from the engine's environment. Without that, SDL on a
Wayland desktop opens the game window (and plays its sound) on the real desktop
instead of drawing into Xvfb.
Optional: `OPENBOR_DISPLAY`, `OPENBOR_WIDTH`/`OPENBOR_HEIGHT`, `OPENBOR_ARGS`,
and `OPENBOR_STREAM=1`. `OPENBOR_STREAM=1` also needs `gst-launch-1.0` with the
GStreamer plugins listed below.

### Streaming (not published yet)

- **Sound:** each runner loads its own null sink, `playhall_openbor_<N>` (N is
  the X display number, e.g. 99 for `:99`), and the engine plays into it (SDL's
  PulseAudio driver, `PULSE_SINK` set). The capture reads that sink's monitor
  (`playhall_openbor_<N>.monitor`), so it records the game, never the default
  input (usually the microphone). The sink is removed when the runner stops.
  The sink is tagged with the runner's pid. A second runner on the same display
  never removes a sink whose runner is still running: it refuses audio capture
  instead. A same-name sink with no tag (loaded by hand, or by the first
  version of the spike) is left alone too, because nothing says whether it is in
  use: the runner refuses audio capture and prints the
  `pactl unload-module <id>` command to run if the sink is stale. It removes a
  same-name sink only when the runner that tagged it has stopped.
  Two runners that start on one display at the same moment can both pass those
  checks before either has loaded a sink. After loading, each looks again: the
  runner whose sink module has the higher number unloads only its own module
  and refuses audio capture, and the other keeps the sink. (Xvfb refuses the
  second runner on the display anyway, so this only closes the short gap before
  that.) The runner finds its own sink by the module that loaded it, so a second
  sink with the same name is never picked, and it moves streams by the sink's
  number, not its name.
  SDL connects to the host's default sink by name and ignores `PULSE_SINK`, so
  the runner moves the engine's stream onto its sink, and keeps it there, while
  the runner runs. A `pactl` call that fails during this (a timeout, say) is
  logged and the next pass tries again; routing only ends when the runner
  stops. For the first 2 seconds it checks every 50 ms, then every 250 ms, so
  the time the engine's sound plays on the host's default sink is short. It is
  not zero: that first stream can play for a moment before it is moved.
- **Stream memory:** the sound server remembers which sink an app's stream was
  moved to, by app name. With one name for every runner, the next engine could
  open straight onto another runner's sink and bleed into that room's capture.
  So each engine gets its own app name, `playhall-openbor-<N>`
  (`SDL_AUDIO_DEVICE_APP_NAME`, with `PULSE_PROP=application.name=...` as a
  fallback), and the memory for one runner never points at another's sink. A
  later engine on the same display is also remembered onto its own sink.
  Checked on the laptop with a test player (a stream with the same app name went
  straight onto the sink it had been moved to); not yet checked with the engine
  itself, which is not installed there.
- **Routing matches only the engine's own process id.** That is right: nothing
  else on the host is moved. But if the engine is ever started through a
  wrapper that forks rather than execs, no stream will match and the capture
  will be silent (no microphone: it fails safe). If no stream from the engine has
  appeared after 10 seconds, the runner says so once; a silent game also
  triggers it, so it is a hint rather than an error.
- If the sink can't be created, the runner refuses audio capture: the engine
  stays silent, no capture starts, and video still runs. Xvfb or the engine
  failing to start stops the runner.
- Video: `ximagesrc` (the virtual screen) → `openh264enc` (1.5 Mbps, 60 fps) →
  RTP to `127.0.0.1:5004`. Audio: `pulsesrc device=playhall_openbor_<N>.monitor`
  → Opus → RTP to `127.0.0.1:5006`. Each chain has a queue before its UDP sink;
  without it GStreamer warns about latency.
- **Shutdown:** SIGINT, SIGTERM and SIGHUP stop the engine, the capture, Xvfb
  and the sink. So do the engine exiting, an uncaught error, and a failed
  start. A SIGKILL of the runner itself is not handled: its engine, Xvfb and
  sink can keep running. Nothing covers that yet, because the spike runs
  directly on the laptop, not in a container. Until a container is in place, kill
  any leftover engine and Xvfb by hand after a SIGKILL. The next runner on that
  display then removes the stopped runner's sink.
- Checked locally, with the engine's sound on the monitor: 201 audio packets
  and 247 video packets in 4 s on the two ports. Opus packets are 20 ms each, so
  the packet count does not change with sound. The bytes do: with a test tone
  played into the sink, the same 201 audio packets carried 34,617 bytes, up from
  3,015 with the engine running and nothing else played. That is what shows the
  monitor carries the sound. The video bitrate was not measured here.
- This GStreamer build has no `x264enc`, `avenc_h264` or `whipclientsink`, so
  H.264 comes from openh264.
- **Not done: LiveKit publishing.** Options: (a) LiveKit ingress over WHIP (needs
  the ingress service in compose; the ffmpeg WHIP path is unverified); (b) a Node
  publisher with `@livekit/rtc-node` reading the RTP ports; (c) `webrtcbin` with
  a LiveKit signalling client (most work). **Next step:** pick (a) or (b) and get
  one frame into a LiveKit room.

### Laptop measurements

Fedora laptop, not a server. "One core" = 100% CPU.

| What | Result |
|---|---|
| OpenBOR at its start screen, 640×480 | 145–192% of one core; ~110 MB RSS; 29 threads. Unthrottled, since Xvfb has no vsync |
| Xvfb | 7–10% of one core; 17–19 MB RSS |
| Capture + H.264, 640×480, 60 fps | ~21% of one core; 26 MB RSS |
| Opus, 10 s of 48 kHz stereo | 1.2% of one core |
| Menu key to screen change (log viewer) | median 20–30 ms over two runs of 15 (min 22, max 47), including the xdotool process start (17–21 ms) |
| One xdotool key press (down and up) | median 16 ms, p95 18 ms (100 runs) |

- The engine uses about two cores even at its start screen, so a per-runner CPU
  cap needs a frame limit to be useful. In-game load is not measured.
- The xdotool cost matters at 60 updates a second for four players: a
  persistent XTest injector would avoid a process start per key change.
- Not measured: in-game load, four players at once, LiveKit, browser and network
  latency.

Not in this PR: LiveKit publishing, the podman runner, the admin OpenBOR page,
mod import, and the in-game binding check.
