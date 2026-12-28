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
display (Xvfb), a null audio sink in a sound server of its own (PipeWire),
and a small Playhall agent. The controller starts and stops runners over the podman API socket (as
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
  engine's saved settings (`Saves/bor.cfg`), touching only the key slots. An
  engine button we don't use that holds one of our keys is cleared (see
  "Menu keys" below).
- `src/server/openbor/spike.ts`: the Xvfb, engine and xdotool commands, as
  argument lists (no shell), run from the engine's game folder.
- `src/server/openbor/stream.ts`: the GStreamer capture and encode command
  (H.264 and Opus over RTP on localhost), and the raw capture the LiveKit
  publisher reads (pictures and sound on two pipes).
- `src/server/openbor/publish.ts` and `publisher.ts`: with `OPENBOR_LIVEKIT=1`,
  the runner joins the room's table channel and sends the game's picture and
  sound there; seated players' buttons come back as LiveKit data. See
  "Publishing into a room".
- `src/server/openbor/limit.ts`: the per-seat budget for key changes (see
  "Publishing into a room").
- `npm run openbor:spike`: writes the bindings, starts Xvfb and `OPENBOR_BIN`
  (a local build, not in the repo), then reads `{"slot":1,"buttons":["attack"]}`
  lines on stdin and presses the keys on the virtual display.
- `scripts/openbor-delay/`: the four-player delay test (see "Through a LiveKit
  room, four players").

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
- **Key injection:** xdotool keys reach the engine. With the spike's bindings
  written, each player's jump key opens the engine's log viewer (checked for
  all four players, by xdotool and through the room).
- **Menu keys:** the engine's start menu uses the players' bound keys, not
  fixed ones (attack starts, jump opens the logs, special or Escape quits).
  It only acts on one button at a time. The engine's own P1 defaults left
  attack3 on Z and attack4 on X, so P1's attack and jump each pressed two
  buttons and P1 couldn't use the menu (and in a game, jump would also have
  pressed attack4). `withBindings` now clears any engine button left on one of
  our keys.

### Still open

- **In-game bindings:** the menu follows the bindings (above); inside a game
  they still need checking, with a mod we have the right to use. We don't have
  one yet.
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

Needs `Xvfb`, `xdotool` and `pactl` installed. With `OPENBOR_STREAM=1` it also
needs `pipewire`, `wireplumber` and `pipewire-pulse` (see Streaming).
The engine is always started on X11 on the runner's own display: the runner sets
`SDL_VIDEODRIVER=x11` and `DISPLAY=<OPENBOR_DISPLAY>`, and removes `WAYLAND_DISPLAY`
and `WAYLAND_SOCKET` from the engine's environment. Without that, SDL on a
Wayland desktop picks Wayland even with `WAYLAND_DISPLAY` unset, opens the game
window (and plays its sound) on the real desktop instead of drawing into Xvfb,
and the virtual screen stays black (the log shows the desktop's size, e.g.
3840x2160, instead of 640x480). A server with no desktop is not affected.
Optional: `OPENBOR_DISPLAY`, `OPENBOR_WIDTH`/`OPENBOR_HEIGHT`, `OPENBOR_ARGS`,
and `OPENBOR_STREAM=1`. `OPENBOR_STREAM=1` also needs `gst-launch-1.0` with the
GStreamer plugins listed below.

### Streaming

- **Sound:** each runner loads its own null sink, `playhall_openbor_<N>` (N is
  the X display number, e.g. 99 for `:99`), and the engine plays into it (SDL's
  PulseAudio driver, `PULSE_SINK` set). The capture reads that sink's monitor
  (`playhall_openbor_<N>.monitor`), so it records the game, never the default
  input (usually the microphone).

  The sink is removed when the runner stops. The sink is tagged with the
  runner's pid. A second runner on the same display never removes a sink whose
  runner is still running: it refuses audio capture instead. A same-name sink
  with no tag (loaded by hand, or by the first version of the spike) is left
  alone too, because nothing says whether it is in use: the runner refuses
  audio capture and prints the `pactl unload-module <id>` command to run if the
  sink is stale. It removes a same-name sink only when the runner that tagged
  it has stopped. An untagged same-name sink that appears between the two looks
  (below) gets the same message and command.

  Two runners that start on one display at the same moment can both pass those
  checks before either has loaded a sink. After loading, each looks again: the
  runner whose sink module has the higher number unloads only its own module
  and refuses audio capture, and the other keeps the sink. (Xvfb refuses the
  second runner on the display anyway, so this only closes the short gap before
  that.) The runner finds its own sink by the module that loaded it, so a
  second sink with the same name is never picked, and it moves streams by the
  sink's number, not its name.

  SDL connects to the host's default sink by name and ignores `PULSE_SINK`, so
  on the host's own sound server the engine's first stream would start on the
  host's default output. By default (`OPENBOR_AUDIO_SERVER=private`) the runner
  therefore starts a sound server of its own (see below) and the engine and the
  capture connect to that one only (`PULSE_SERVER`), so there is no real output
  for a stream to land on.
- **The runner's own sound server (the default, #176):** the runner starts
  `pipewire`, `wireplumber` (profile `policy`, which has no sound card,
  Bluetooth or camera monitors) and `pipewire-pulse` in a private folder
  (`/tmp/phaud-XXXXXX`, mode 0700), with their runtime, config and state paths
  all inside it.

  The server has one placeholder sink (`auto_null`); the runner loads its null
  sink into it and makes it the default, so the engine's stream starts on that
  sink from its first sample. Network speaker discovery (AirPlay) is switched
  off, and the runner then checks the server's sink list and refuses to use it
  if anything but the placeholder is there. WirePlumber's stream memory lives
  in the private folder too, so the user's own settings are never read or
  changed. Everything is stopped and the folder removed when the runner stops.

  If the server or the sink can't be made, the runner refuses audio capture:
  the engine is started on the silent driver, never on the host's output. It
  needs `pipewire`, `wireplumber` and `pipewire-pulse` installed (a host that
  only has PulseAudio can use `OPENBOR_AUDIO_SERVER=shared`).

  A runner killed with SIGKILL cannot clean up: its three processes keep
  running and its folder stays until the next runner starts. That one ends the
  processes and removes the folder, but only when the runner named in the
  folder's `owner` file is gone, so runners still going keep their sound. It
  ends only processes named `pipewire`, `wireplumber` or `pipewire-pulse`, and
  leaves anything else in the folder running. Don't clear `/tmp/phaud-*` by
  hand: that would also take down live runners.
- **`OPENBOR_AUDIO_SERVER=shared`** is the older way, for a host with no real
  outputs (or where the host's server is the one wanted): the runner's sink is
  loaded on the host's server, and the engine's stream is moved onto it. A
  `pactl` call that fails during this (a timeout, say) is logged and the next
  pass tries again; routing only ends when the runner stops. For the first 2
  seconds it checks every 50 ms, then every 250 ms. That gap is short but not
  zero: the first stream can play on the host's default output for a moment
  before it is moved. Do not use it on a machine where that matters.
  If the sound server does not report which module owns a sink ("Owner Module"),
  the runner uses the one sink with the runner's name; with two such sinks it
  can't tell which is its own and says so (routing logs it) instead of guessing.
- **Stream memory** (matters with `shared`; the private server's is thrown away
  with it): the sound server remembers which sink an app's stream was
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
- LiveKit publishing: see the next section. It took option (b), a Node
  publisher with `@livekit/rtc-node`, but reads raw frames instead of the RTP
  ports, so nothing is encoded twice.

### Publishing into a room (off by default)

With `OPENBOR_STREAM=1` and `OPENBOR_LIVEKIT=1`, the runner sends the game into
a Playhall room's table channel instead of the RTP ports:

- **Who it is:** a LiveKit participant `openbor:<N>` (N is the display number)
  named "The game", in `<ROOM>:table`. Its token lets it send only a screen
  share and screen-share sound; it can't listen, watch, or send data or a
  camera. Like the table camera, it isn't in the people list.
- **Which runner may stay:** the server's room sync keeps `openbor:<N>` at the
  table only if N is the runner listed for that room in the server's
  `OPENBOR_KNOWN_RUNNERS` (`CODE=97,CODE2=98`). Any other `openbor:` participant,
  at the table or in another channel, is removed. Until the server starts
  runners itself, list each one there by hand; removing a runner when its game
  ends comes with that step.
- **Picture:** GStreamer reads the virtual screen as raw I420 frames on a pipe;
  the publisher sends them as a VP8 screen share, 640x480, up to 60 fps,
  2.5 Mbps at most. A slow moment drops old frames instead of adding delay.
- **Sound:** the runner's sink monitor, 48 kHz stereo on a second pipe, sent as
  Opus (screen-share sound). Players hear it with the table's voice.
- **Buttons:** a seated player sends `{"buttons":["left","jump"]}` as LiveKit
  data on the topic `openbor-input`. The slot comes from who sent it
  (`OPENBOR_SEATS`), never from the message; anyone else, other topics,
  messages over 256 bytes and unknown buttons are ignored. A player leaving
  the room lets go of their keys.
- **Key-change budget:** each key change starts one xdotool process, so each
  seat may make 60 key changes a second, with bursts of up to 16 (a held
  button sent again costs nothing). An update over budget waits, and a newer
  one from the same seat replaces it, so a flood ends on the latest buttons and
  one seat flooding never slows the others. Releasing all of a seat's keys
  when its player leaves or the runner stops is never held back. A player's own
  key release counts like any change, so in a flood it can wait (about 0.13 s
  at most). Playhall's own tokens still can't send
  data, so for now only a test page can press buttons; the in-room controls
  are a later step. When they come, grant data only to seated players in the
  table channel, and only while the room has a runner.
- **In the room:** while the game's picture is there, it covers the stage for
  people in the table's voice, whole frame and sharp pixels.

| Setting | Meaning |
|---|---|
| `OPENBOR_LIVEKIT` | `1` sends into a room (needs `OPENBOR_STREAM=1` too) |
| `OPENBOR_ROOM` | The Playhall room code |
| `OPENBOR_SEATS` | Who plays which slot: `1=<user id>,2=<user id>` (up to 4) |
| `OPENBOR_FPS` | Frames per second, 1-60 (default 60) |
| `OPENBOR_KNOWN_RUNNERS` | On the Playhall server: each room's runner display, `CODE=97,CODE2=98` |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The same as the Playhall server's |

`@livekit/rtc-node` is a development dependency for now: the runner is not
part of the server or its image yet.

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
- Not measured: in-game load.

#### Through a LiveKit room, four players

Same laptop: LiveKit 1.13 in a local container, the runner publishing, and
four Chromium pages each joined as one seated player (each on its own slot).
Each page sends its buttons as data 60 times a second (as a gamepad would),
presses jump, and times until the engine's log viewer is on its screen
(`requestVideoFrameCallback`: the time the browser expects to show that
frame). Escape closes the viewer between tries. 20 tries per player, taken in
turn; all 80 worked, none timed out.

| Button to picture on screen | median | p95 | min | max |
|---|---|---|---|---|
| P1 | 104 ms | 129 ms | 73 ms | 155 ms |
| P2 | 136 ms | 153 ms | 108 ms | 161 ms |
| P3 | 107 ms | 133 ms | 92 ms | 151 ms |
| P4 | 123 ms | 140 ms | 109 ms | 158 ms |
| All 80 | 118 ms | 153 ms | 73 ms | 161 ms |

Over all 80, that is within the 60-120 ms guess for the median, above it at
p95.

The frame reached the browser (its receive time, before decoding and showing)
about 20 ms earlier: median 96 ms, p95 126 ms over all 80.

What the time includes: the data message to LiveKit and on to the runner,
one xdotool process per key change (~16 ms, above), the engine's next frame,
capture at 60 fps, VP8 encoding, LiveKit to the browser, its jitter buffer
and decoding. Everything ran on one laptop, so there is no network in it; on
a LAN add a few ms each way. The spread between players is not explained (each
slot's keys are the same kind of work); P2 and P4 were both slower than P1
and P3 in 13 of the 20 rounds.

CPU while the four pages watched (100 = one core): engine 188%, Xvfb 10%,
raw capture 15%, runner (Node, VP8 and Opus encoding, data) 90%, LiveKit 40%,
the four Chromium pages together 209%. The runner's 90% replaces the RTP
capture's encoding (~21%), so a runner is now about three cores, most of it
the unthrottled engine.

Sound: a test tone played into the runner's sink reached a player in the
room (level 0.35 against 0.00 before it).

These numbers were taken before the key-change budget above; at normal play it
lets every change straight through.

To run it again: `scripts/openbor-delay/measure.mts` drives four muted headless
Chromium pages (`page.ts`), and its header has the full command. Start a runner
in a room (here `TEST7`) with
`OPENBOR_SEATS=1=tester-1,2=tester-2,3=tester-3,4=tester-4`, then run
`OPENBOR_ROOM=TEST7 OPENBOR_DISPLAY=:97 npx tsx scripts/openbor-delay/measure.mts`
with the same `LIVEKIT_*` settings. The script makes its own player tokens
for `tester-1`..`tester-4`, signed with the LiveKit key and secret, because
they need `canPublishData`, which Playhall's own tokens don't grant yet. `OPENBOR_DISPLAY` must be the
runner's own Xvfb display, because the script sends Escape there with
`xdotool`. If a
Playhall server shares that LiveKit, add `TEST7=97` to its
`OPENBOR_KNOWN_RUNNERS`. It prints the table's numbers as JSON (`TRIALS`
tries per player, default 20; `RESULTS=<file>` also saves every try). It needs
xdotool, to close the log viewer on the runner's display.

Still to do: a persistent key injector (instead of one xdotool per change) to
take the ~16 ms out, and a frame cap for the engine.

The room screenshot (`docs/screenshots/openbor-room.png`) is the engine's own
start menu with no game loaded ("No Mods In Paks Folder!"), in a demo room;
it shows the picture reaching the room, not a playable game.

Not done yet: the podman runner, starting a runner from the server, in-room
controls (and the data permission they need), the admin OpenBOR page, mod
import, and the in-game binding check.
