// OpenBOR spike (phase 3, #7): sends the runner's picture and sound into the
// room's table channel as a LiveKit participant ("The game", identity
// openbor:<display number>), and passes the players' buttons it receives as
// LiveKit data to the runner. Settings and input rules: publish.ts.
//
// GStreamer captures raw frames (rawCaptureCommand in stream.ts); LiveKit's
// Node SDK (@livekit/rtc-node, a dev dependency: spike only, not in the app
// image) encodes and sends them. The picture goes as a screen share and the
// sound as screen-share audio, so the room's clients can tell it from cameras
// and microphones.

import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';
import {
  AudioFrame,
  AudioSource,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  VideoBufferType,
  VideoFrame,
  VideoSource,
  type RemoteParticipant,
} from '@livekit/rtc-node';
import { gameToken } from '../media';
import { childStoppable, type ChildLike, type Stoppable } from './session';
import { childEnv } from './spike';
import { FrameCutter, i420Size, rawCaptureCommand, RAW_AUDIO, RAW_AUDIO_FD, RAW_VIDEO_FD } from './stream';
import { inputFromData, type PublishConfig } from './publish';
import type { PlayerInput, PlayerSlot } from './keymap';

/** 10 ms of sound per AudioFrame, as LiveKit expects. */
const AUDIO_SAMPLES = RAW_AUDIO.rate / 100;
const AUDIO_BYTES = AUDIO_SAMPLES * RAW_AUDIO.channels * 2;
/** How much sound may wait to be sent before the oldest is dropped (ms). */
const AUDIO_QUEUE_MS = 100;

export interface PublisherOptions {
  config: PublishConfig;
  display: string;
  width: number;
  height: number;
  /** The runner's sink monitor (never the default input). */
  audioDevice: string;
  /** The runner's own sound server (audio-server.ts); unset is the host's. */
  pulseServer?: string;
  /** A seated player's buttons changed. */
  onInput(input: PlayerInput): void;
  /** A seated player left the room: release their keys. */
  onLeave(slot: PlayerSlot): void;
  /** The capture or the connection ended without being asked to. */
  onFail(reason: string): void;
  log(line: string): void;
}

export class GamePublisher implements Stoppable {
  readonly name = 'LiveKit publisher';
  private room: Room | null = null;
  private capture: Stoppable | null = null;
  private video: VideoSource | null = null;
  private audio: AudioSource | null = null;
  private stopping = false;
  private audioBusy = false;
  private audioWaiting: AudioFrame[] = [];
  /** Frames sent, for the log on stop. */
  sentFrames = 0;
  droppedFrames = 0;

  constructor(private readonly opts: PublisherOptions) {}

  async start(): Promise<void> {
    const { config, width, height, log } = this.opts;
    const token = await gameToken(config.media, { code: config.code, runner: config.runner });
    const room = (this.room = new Room());
    room.on(RoomEvent.DataReceived, (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      const input = inputFromData(config.seats, participant?.identity, topic, payload);
      if (input) this.opts.onInput(input);
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
      const slot = config.seats.get(participant.identity);
      if (slot) this.opts.onLeave(slot);
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!this.stopping) this.opts.onFail('The game was disconnected from the room.');
    });
    await room.connect(config.wsUrl, token, { autoSubscribe: false, dynacast: true });
    if (this.stopping) return;
    log(`Connected to ${config.code}:table as openbor:${config.runner}; ${config.seats.size} seat(s) can send buttons.`);

    this.video = new VideoSource(width, height);
    this.audio = new AudioSource(RAW_AUDIO.rate, RAW_AUDIO.channels, AUDIO_QUEUE_MS);
    const videoTrack = LocalVideoTrack.createVideoTrack('openbor-picture', this.video);
    const audioTrack = LocalAudioTrack.createAudioTrack('openbor-sound', this.audio);
    const participant = room.localParticipant;
    if (!participant) throw new Error('Connected without a local participant.');
    await participant.publishTrack(
      videoTrack,
      new TrackPublishOptions({
        source: TrackSource.SOURCE_SCREENSHARE,
        simulcast: false,
        videoEncoding: { maxBitrate: BigInt(2_500_000), maxFramerate: config.fps },
      }),
    );
    await participant.publishTrack(
      audioTrack,
      new TrackPublishOptions({ source: TrackSource.SOURCE_SCREENSHARE_AUDIO, dtx: false, red: false }),
    );
    if (this.stopping) return;
    this.startCapture();
  }

  private startCapture(): void {
    const { config, display, width, height, audioDevice, pulseServer, log } = this.opts;
    const command = rawCaptureCommand({ display, fps: config.fps, audioDevice, pulseServer }, width, height);
    const stdio: ('ignore' | 'inherit' | 'pipe')[] = ['ignore', 'inherit', 'inherit'];
    stdio[RAW_VIDEO_FD] = 'pipe';
    stdio[RAW_AUDIO_FD] = 'pipe';
    const child: ChildProcess = spawn(command.file, command.args, { stdio, env: childEnv(command) });
    child.on('error', (err) => this.opts.onFail(`The capture could not start: ${err.message}.`));
    child.on('exit', (code, signal) => {
      if (!this.stopping) this.opts.onFail(`The capture stopped on its own (${code !== null ? `exit code ${code}` : `signal ${signal}`}).`);
    });
    this.capture = childStoppable('Raw capture', child as ChildLike);

    const frames = new FrameCutter(i420Size(width, height));
    (child.stdio[RAW_VIDEO_FD] as Readable).on('data', (chunk: Buffer) => {
      const ready = frames.push(chunk);
      if (!ready.length || !this.video) return;
      // Only the newest frame matters: older ones would only add delay.
      this.droppedFrames += ready.length - 1;
      const last = ready[ready.length - 1];
      this.video.captureFrame(new VideoFrame(new Uint8Array(last.buffer, last.byteOffset, last.length), width, height, VideoBufferType.I420));
      this.sentFrames++;
    });

    const sound = new FrameCutter(AUDIO_BYTES);
    (child.stdio[RAW_AUDIO_FD] as Readable).on('data', (chunk: Buffer) => {
      for (const piece of sound.push(chunk)) {
        // Int16Array needs an aligned copy of its own.
        const samples = new Int16Array(piece.length / 2);
        Buffer.from(samples.buffer).set(piece);
        this.audioWaiting.push(new AudioFrame(samples, RAW_AUDIO.rate, RAW_AUDIO.channels, AUDIO_SAMPLES));
      }
      // Keep the queue short: if sending falls behind, drop the oldest sound.
      const max = AUDIO_QUEUE_MS / 10;
      if (this.audioWaiting.length > max) this.audioWaiting.splice(0, this.audioWaiting.length - max);
      void this.pumpAudio();
    });
    log(`Sending the picture (${width}x${height} at up to ${config.fps} fps) and the sound from ${audioDevice}.`);
  }

  private async pumpAudio(): Promise<void> {
    if (this.audioBusy) return;
    this.audioBusy = true;
    try {
      let frame: AudioFrame | undefined;
      while (!this.stopping && this.audio && (frame = this.audioWaiting.shift())) await this.audio.captureFrame(frame);
    } catch (err) {
      if (!this.stopping) this.opts.log(`Sound not sent: ${(err as Error).message}`);
    } finally {
      this.audioBusy = false;
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.audioWaiting = [];
    await this.capture?.stop();
    const room = this.room;
    this.room = null;
    await room?.disconnect().catch(() => {});
    await this.video?.close().catch(() => {});
    await this.audio?.close().catch(() => {});
    this.opts.log(`The game left the room (${this.sentFrames} frames sent, ${this.droppedFrames} skipped to keep up).`);
  }

  stopNow(): void {
    this.stopping = true;
    this.capture?.stopNow();
  }
}
