import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNNER_IMAGE,
  RunnerControl,
  RunnerError,
  createBody,
  roomContainerName,
  type PodmanRequest,
  type PodmanResponse,
  type RunnerLimits,
} from './runner-control';

const LIMITS: RunnerLimits = { maxRooms: 2, memoryBytes: 1024 * 1024 * 1024, cpus: 1.5, pids: 256 };

/** A fake libpod API that keeps containers between calls, like podman does. */
class FakePodman {
  readonly containers = new Map<string, string>(); // name -> state
  readonly calls: PodmanRequest[] = [];
  /** Lets a test replace an answer; return undefined to use the normal one. */
  override?: (req: PodmanRequest) => PodmanResponse | undefined;

  transport = async (req: PodmanRequest): Promise<PodmanResponse> => {
    this.calls.push(req);
    const forced = this.override?.(req);
    if (forced) return forced;
    if (req.method === 'GET' && req.path.startsWith('/libpod/containers/json')) {
      return { status: 200, body: [...this.containers].map(([name, State]) => ({ Names: ['/' + name], State })) };
    }
    if (req.method === 'POST' && req.path.startsWith('/libpod/containers/create?name=')) {
      const name = decodeURIComponent(req.path.split('name=')[1]);
      // What podman 5.7 really answers for a name clash.
      if (this.containers.has(name)) return { status: 500, body: { cause: 'that name is already in use' } };
      this.containers.set(name, 'created');
      return { status: 201 };
    }
    const match = req.path.match(/^\/libpod\/containers\/([^/?]+)(\/start|\/stop\?timeout=10)?(\?force=true)?$/);
    if (!match) return { status: 500 };
    const name = match[1];
    if (!this.containers.has(name)) return { status: 404 };
    if (req.method === 'POST' && match[2] === '/start') {
      if (this.containers.get(name) === 'running') return { status: 304 };
      this.containers.set(name, 'running');
      return { status: 204 };
    }
    if (req.method === 'POST' && match[2] === '/stop?timeout=10') {
      this.containers.set(name, 'exited');
      return { status: 204 };
    }
    if (req.method === 'DELETE') {
      this.containers.delete(name);
      return { status: 200 };
    }
    return { status: 500 };
  };

  count(method: string, path: string): number {
    return this.calls.filter((c) => c.method === method && c.path.startsWith(path)).length;
  }
}

test('room ids accept only plain lowercase names', () => {
  assert.equal(roomContainerName('room-1'), 'playhall-openbor-room-1');
  for (const bad of ['', 'Room', '../x', 'a/b', 'a b', '-lead', 'x'.repeat(41), 'a;rm']) {
    assert.throws(() => roomContainerName(bad), (e: unknown) => e instanceof RunnerError && e.code === 'bad-room', bad);
  }
});

test('create body is fixed except for the room name and limits', () => {
  const body = createBody('room-1', LIMITS) as Record<string, any>;
  assert.equal(body.image, RUNNER_IMAGE);
  assert.equal(body.name, 'playhall-openbor-room-1');
  assert.equal(body.privileged, false);
  assert.deepEqual(body.cap_drop, ['ALL']);
  assert.equal(body.no_new_privileges, true);
  assert.equal(body.user, '1000:1000');
  assert.equal(body.resource_limits.memory.limit, LIMITS.memoryBytes);
  assert.equal(body.resource_limits.cpu.quota, 150000);
  assert.equal(body.resource_limits.cpu.period, 100000);
  // The process cap sits in resource_limits; a top-level `pids_limit` is silently ignored by libpod.
  assert.equal(body.resource_limits.pids.limit, 256);
  assert.equal(body.pids_limit, undefined);
  // The engine volume is a named volume, read-only, and the only one; there is no `mounts` list.
  assert.deepEqual(body.volumes, [{ name: 'playhall-openbor-engine', dest: '/opt/openbor', options: ['ro'] }]);
  assert.equal(body.mounts, undefined);
});

test('start creates then starts a container, using the libpod paths', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  const { name } = await control.startRoom('room-1');
  assert.equal(name, 'playhall-openbor-room-1');
  assert.ok(fake.calls.some((c) => c.path === '/libpod/containers/create?name=playhall-openbor-room-1'));
  assert.ok(fake.calls.some((c) => c.path === '/libpod/containers/playhall-openbor-room-1/start'));
  assert.deepEqual(await control.runningRooms(), ['room-1']);
});

test('the room cap refuses a third room without creating it', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await control.startRoom('room-2');
  const creates = fake.count('POST', '/libpod/containers/create');
  await assert.rejects(control.startRoom('room-3'), (e: unknown) => e instanceof RunnerError && e.code === 'room-cap');
  assert.equal(fake.count('POST', '/libpod/containers/create'), creates);
});

test('a room already running is refused and its container is left alone', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  const creates = fake.count('POST', '/libpod/containers/create');
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'already-running');
  assert.equal(fake.count('POST', '/libpod/containers/create'), creates);
  assert.equal(fake.count('DELETE', '/libpod/containers/'), 0);
  assert.equal(fake.containers.get('playhall-openbor-room-1'), 'running');
});

test('a restarted helper counts the rooms podman already runs', async () => {
  const fake = new FakePodman();
  const before = new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1 });
  await before.startRoom('room-1');
  const after = new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1 });
  await assert.rejects(after.startRoom('room-2'), (e: unknown) => e instanceof RunnerError && e.code === 'room-cap');
  await assert.rejects(after.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'already-running');
  assert.equal(fake.containers.get('playhall-openbor-room-1'), 'running');
});

test('an exited room does not hold a slot', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1 });
  await control.startRoom('room-1');
  fake.containers.set('playhall-openbor-room-1', 'exited'); // the engine quit on its own
  assert.deepEqual(await control.runningRooms(), []);
  await control.startRoom('room-2');
  assert.deepEqual(await control.runningRooms(), ['room-2']);
});

test('concurrent starts cannot both pass the cap', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const fake = new FakePodman();
  const slow = async (req: PodmanRequest) => {
    if (req.path.startsWith('/libpod/containers/create')) await gate;
    return fake.transport(req);
  };
  const control = new RunnerControl(slow, { ...LIMITS, maxRooms: 1 });
  const first = control.startRoom('room-1');
  const second = control.startRoom('room-2');
  release();
  await first;
  await assert.rejects(second, (e: unknown) => e instanceof RunnerError && e.code === 'room-cap');
  assert.deepEqual(await control.runningRooms(), ['room-1']);
});

test('a failed create does not delete anything, since nothing was made', async () => {
  const fake = new FakePodman();
  fake.override = (req) => (req.path.startsWith('/libpod/containers/create') ? { status: 500 } : undefined);
  const control = new RunnerControl(fake.transport, LIMITS);
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'podman');
  assert.equal(fake.count('DELETE', '/libpod/containers/'), 0);
  assert.deepEqual(await control.runningRooms(), []);
});

test('a failed start removes the container this call created, and nothing else', async () => {
  const fake = new FakePodman();
  fake.override = (req) => (req.path.endsWith('/start') ? { status: 500 } : undefined);
  const control = new RunnerControl(fake.transport, LIMITS);
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'podman');
  const removal = fake.calls.at(-1);
  assert.equal(removal?.method, 'DELETE');
  assert.equal(removal?.path, '/libpod/containers/playhall-openbor-room-1?force=true');
  assert.deepEqual(await control.runningRooms(), []);
});

test('a name conflict is refused and the existing container is never removed', async () => {
  const fake = new FakePodman();
  fake.containers.set('playhall-openbor-room-1', 'exited');
  const control = new RunnerControl(fake.transport, LIMITS);
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'already-running');
  assert.equal(fake.count('DELETE', '/libpod/containers/'), 0);
  assert.equal(fake.containers.get('playhall-openbor-room-1'), 'exited');
});

test('a room that exited can be stopped, and the same id then starts again', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1 });
  await control.startRoom('room-1');
  fake.containers.set('playhall-openbor-room-1', 'exited'); // the engine quit on its own
  await control.stopRoom('room-1');
  assert.equal(fake.containers.has('playhall-openbor-room-1'), false);
  assert.equal(fake.count('POST', '/libpod/containers/playhall-openbor-room-1/stop'), 0);
  await control.startRoom('room-1');
  assert.deepEqual(await control.runningRooms(), ['room-1']);
});

test('stop stops and removes the room, then frees the slot', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await control.stopRoom('room-1');
  assert.deepEqual(await control.runningRooms(), []);
  assert.equal(fake.containers.has('playhall-openbor-room-1'), false);
});

test('a stop that finds the container already gone counts as stopped', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  fake.override = (req) => (req.path.endsWith('/stop?timeout=10') ? { status: 404 } : undefined);
  await control.stopRoom('room-1');
  assert.deepEqual(await control.runningRooms(), []);
});

test('stopping a room that is not running is refused without a stop call', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await assert.rejects(control.stopRoom('room-9'), (e: unknown) => e instanceof RunnerError && e.code === 'not-running');
  assert.equal(fake.count('POST', '/libpod/containers/'), 0);
});

test('a failed stop leaves the room counted, so it can be stopped again', async () => {
  const fake = new FakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  fake.override = (req) => (req.path.endsWith('/stop?timeout=10') ? { status: 500 } : undefined);
  await assert.rejects(control.stopRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'podman');
  assert.deepEqual(await control.runningRooms(), ['room-1']);
  fake.override = undefined;
  await control.stopRoom('room-1');
  assert.deepEqual(await control.runningRooms(), []);
});

test('bad limits are refused at construction', () => {
  const fake = new FakePodman();
  assert.throws(() => new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 0 }), RunnerError);
  assert.throws(() => new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1.5 }), RunnerError);
});
