// OpenBOR game-room runner control (playhall #7, step 1). The web app must not
// hold the podman socket, so this module is used only by a small separate
// helper process that runs under its own host user. The helper accepts exactly
// two requests: "start a game room" and "stop it". The image, command, mounts
// and network are fixed here, and a room id is the only input from outside.
// Limits are enforced before any podman call: a room cap, and CPU, memory and
// process caps on every container. Rooms are counted from podman, not kept in
// memory, so a helper restart does not lose track of running rooms. Pure logic:
// the transport to podman is passed in, so tests use a fake podman API.
//
// All paths are the libpod API (/libpod/...) and the create body is libpod's
// SpecGenerator format, so the limits and volumes are applied as written.

export const RUNNER_IMAGE = 'localhost/playhall-openbor:latest';
const ROOM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME_PREFIX = 'playhall-openbor-';
const ENGINE_VOLUME = 'playhall-openbor-engine';
/** Container states that hold a room slot. An exited room does not. */
const LIVE_STATES = new Set(['created', 'configured', 'running', 'paused', 'restarting', 'stopping']);

export interface RunnerLimits {
  /** Rooms that may run at once on this host. */
  maxRooms: number;
  /** Memory per room, in bytes. */
  memoryBytes: number;
  /** CPU per room, in whole or fractional cores. */
  cpus: number;
  /** Processes and threads per room. */
  pids: number;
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

/** The libpod create body for one room. Only the room name varies. */
export function createBody(roomId: string, limits: RunnerLimits): Record<string, unknown> {
  return {
    name: roomContainerName(roomId),
    image: RUNNER_IMAGE,
    user: '1000:1000',
    privileged: false,
    cap_drop: ['ALL'],
    no_new_privileges: true,
    netns: { nsmode: 'bridge' },
    portmappings: [],
    // Named volumes use the `volumes` list (NamedVolume: name, dest, options).
    volumes: [{ name: ENGINE_VOLUME, dest: '/opt/openbor', options: ['ro'] }],
    resource_limits: {
      memory: { limit: limits.memoryBytes },
      cpu: { quota: Math.round(limits.cpus * 100000), period: 100000 },
      // SpecGenerator has no `pids_limit`; the OCI resource block is where the process cap goes.
      pids: { limit: limits.pids },
    },
    restart_policy: 'no',
  };
}

/** libpod answers a name clash on create with status 500 and this cause, not only with 409. */
function nameTaken(res: PodmanResponse): boolean {
  const cause = (res.body as { cause?: unknown } | undefined)?.cause;
  return res.status === 500 && cause === 'that name is already in use';
}

export class RunnerControl {
  /** Starts run one at a time, so each one counts the rooms the one before it made. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly podman: PodmanTransport,
    private readonly limits: RunnerLimits,
  ) {
    if (!Number.isInteger(limits.maxRooms) || limits.maxRooms < 1) {
      throw new RunnerError('maxRooms must be a whole number of at least 1.', 'room-cap');
    }
  }

  /** Every room container podman has, by room id, with its state (exited ones too). */
  private async roomStates(): Promise<Map<string, string>> {
    const filters = encodeURIComponent(JSON.stringify({ name: [NAME_PREFIX] }));
    const listed = await this.podman({ method: 'GET', path: `/libpod/containers/json?all=true&filters=${filters}` });
    if (listed.status !== 200 || !Array.isArray(listed.body)) {
      throw new RunnerError(`podman could not list the rooms (status ${listed.status}).`, 'podman');
    }
    const rooms = new Map<string, string>();
    for (const item of listed.body as Array<{ Names?: string[]; State?: string }>) {
      const name = (item.Names ?? []).map((n) => n.replace(/^\//, '')).find((n) => n.startsWith(NAME_PREFIX));
      if (name) rooms.set(name.slice(NAME_PREFIX.length), item.State ?? '');
    }
    return rooms;
  }

  /** The room ids of containers in a live state, read from podman. Exited rooms are not listed. */
  async liveRooms(): Promise<Set<string>> {
    const states = await this.roomStates();
    return new Set([...states].filter(([, state]) => LIVE_STATES.has(state)).map(([id]) => id));
  }

  /** Rooms currently holding a slot, as podman reports them. */
  async runningRooms(): Promise<string[]> {
    return [...(await this.liveRooms())].sort();
  }

  startRoom(roomId: string): Promise<{ name: string }> {
    const run = this.queue.then(() => this.startOne(roomId));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async startOne(roomId: string): Promise<{ name: string }> {
    const name = roomContainerName(roomId);
    let created = false;
    try {
      const live = await this.liveRooms();
      if (live.has(roomId)) {
        throw new RunnerError('That room is already running.', 'already-running');
      }
      if (live.size >= this.limits.maxRooms) {
        throw new RunnerError('All game room slots are in use.', 'room-cap');
      }
      const made = await this.podman({
        method: 'POST',
        path: '/libpod/containers/create?name=' + encodeURIComponent(name),
        body: createBody(roomId, this.limits),
      });
      if (made.status === 409 || nameTaken(made)) {
        // A container with this name exists (for example, a room that exited). It is not ours to delete.
        throw new RunnerError('A room container with that name is still there. Stop it first.', 'already-running');
      }
      if (made.status !== 201) {
        throw new RunnerError(`podman refused to create the room (status ${made.status}).`, 'podman');
      }
      created = true;
      const started = await this.podman({ method: 'POST', path: `/libpod/containers/${name}/start` });
      if (started.status !== 204 && started.status !== 304) {
        throw new RunnerError(`podman refused to start the room (status ${started.status}).`, 'podman');
      }
      return { name };
    } catch (err) {
      // Remove only the container this call created, and only if it is still ours to remove.
      if (created) {
        await this.podman({ method: 'DELETE', path: `/libpod/containers/${name}?force=true` }).catch(() => undefined);
      }
      throw err;
    }
  }

  /** Stops and removes a room. A room that already exited is only removed, so its id can be used again. */
  async stopRoom(roomId: string): Promise<void> {
    const name = roomContainerName(roomId);
    const state = (await this.roomStates()).get(roomId);
    if (state === undefined) {
      throw new RunnerError('That room is not running.', 'not-running');
    }
    if (LIVE_STATES.has(state)) {
      const stopped = await this.podman({ method: 'POST', path: `/libpod/containers/${name}/stop?timeout=10` });
      // 304: already stopped. 404: already gone, so the room is stopped and the slot frees itself.
      if (stopped.status !== 204 && stopped.status !== 304 && stopped.status !== 404) {
        throw new RunnerError(`podman refused to stop the room (status ${stopped.status}).`, 'podman');
      }
    }
    const removed = await this.podman({ method: 'DELETE', path: `/libpod/containers/${name}?force=true` });
    if (removed.status !== 200 && removed.status !== 204 && removed.status !== 404) {
      throw new RunnerError(`podman refused to remove the room (status ${removed.status}).`, 'podman');
    }
  }
}
