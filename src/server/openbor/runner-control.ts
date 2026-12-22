// OpenBOR game-room runner control (playhall #7, step 1). The web app must not
// hold the podman socket, so this module is used only by a small separate
// helper process that runs under its own host user. The helper accepts exactly
// two requests: "start a game room" and "stop it". The image, command, mounts
// and network are fixed here, and a room id is the only input from outside.
// Limits are enforced before any podman call: a room cap, and a CPU and memory
// cap on every container. Pure logic: the transport to podman is passed in, so
// tests use a fake podman API.

export const RUNNER_IMAGE = 'localhost/playhall-openbor:latest';
const ROOM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME_PREFIX = 'playhall-openbor-';

export interface RunnerLimits {
  /** Rooms that may run at once on this host. */
  maxRooms: number;
  /** Memory per room, in bytes. */
  memoryBytes: number;
  /** CPU per room, in whole or fractional cores. */
  cpus: number;
}

export interface PodmanRequest {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
}
export interface PodmanResponse {
  status: number;
  body?: unknown;
}
/** Sends one request to the podman API (a unix socket in production). */
export type PodmanTransport = (req: PodmanRequest) => Promise<PodmanResponse>;

export class RunnerError extends Error {
  constructor(
    message: string,
    readonly code: 'bad-room' | 'room-cap' | 'already-running' | 'not-running' | 'podman',
  ) {
    super(message);
    this.name = 'RunnerError';
  }
}

/** The container name for a room. Rejects anything that is not a plain room id. */
export function roomContainerName(roomId: string): string {
  if (!ROOM_ID.test(roomId)) {
    throw new RunnerError('Room id must be lowercase letters, digits and dashes.', 'bad-room');
  }
  return NAME_PREFIX + roomId;
}

/** The podman create body for one room. Only the room name varies. */
export function createBody(roomId: string, limits: RunnerLimits): Record<string, unknown> {
  return {
    name: roomContainerName(roomId),
    image: RUNNER_IMAGE,
    user: '1000:1000',
    read_only: false,
    privileged: false,
    cap_drop: ['ALL'],
    no_new_privileges: true,
    netns: { nsmode: 'bridge' },
    portmappings: [],
    mounts: [
      { type: 'volume', source: 'playhall-openbor-engine', destination: '/opt/openbor', options: ['ro'] },
    ],
    resource_limits: {
      memory: { limit: limits.memoryBytes },
      cpu: { quota: Math.round(limits.cpus * 100000), period: 100000 },
    },
    restart_policy: 'no',
  };
}

export class RunnerControl {
  private readonly rooms = new Set<string>();

  constructor(
    private readonly podman: PodmanTransport,
    private readonly limits: RunnerLimits,
  ) {
    if (!Number.isInteger(limits.maxRooms) || limits.maxRooms < 1) {
      throw new RunnerError('maxRooms must be a whole number of at least 1.', 'room-cap');
    }
  }

  /** Rooms currently started by this helper. */
  runningRooms(): string[] {
    return [...this.rooms].sort();
  }

  async startRoom(roomId: string): Promise<{ name: string }> {
    const name = roomContainerName(roomId);
    if (this.rooms.has(roomId)) {
      throw new RunnerError('That room is already running.', 'already-running');
    }
    if (this.rooms.size >= this.limits.maxRooms) {
      throw new RunnerError('All game room slots are in use.', 'room-cap');
    }
    // Reserve the slot before the await, so two starts cannot both pass the cap.
    this.rooms.add(roomId);
    try {
      const created = await this.podman({
        method: 'POST',
        path: '/containers/create?name=' + encodeURIComponent(name),
        body: createBody(roomId, this.limits),
      });
      if (created.status !== 201) {
        throw new RunnerError(`podman refused to create the room (status ${created.status}).`, 'podman');
      }
      const started = await this.podman({ method: 'POST', path: `/containers/${name}/start` });
      if (started.status !== 204 && started.status !== 304) {
        throw new RunnerError(`podman refused to start the room (status ${started.status}).`, 'podman');
      }
      return { name };
    } catch (err) {
      // Free the slot and remove a half-made container.
      this.rooms.delete(roomId);
      await this.podman({ method: 'DELETE', path: `/containers/${name}?force=true` }).catch(() => undefined);
      throw err;
    }
  }

  async stopRoom(roomId: string): Promise<void> {
    const name = roomContainerName(roomId);
    if (!this.rooms.has(roomId)) {
      throw new RunnerError('That room is not running.', 'not-running');
    }
    const stopped = await this.podman({ method: 'POST', path: `/containers/${name}/stop?timeout=10` });
    if (stopped.status !== 204 && stopped.status !== 304) {
      throw new RunnerError(`podman refused to stop the room (status ${stopped.status}).`, 'podman');
    }
    const removed = await this.podman({ method: 'DELETE', path: `/containers/${name}?force=true` });
    if (removed.status !== 204 && removed.status !== 404) {
      throw new RunnerError(`podman refused to remove the room (status ${removed.status}).`, 'podman');
    }
    this.rooms.delete(roomId);
  }
}
