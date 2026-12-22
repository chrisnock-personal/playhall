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
} from './runner-control';

const LIMITS = { maxRooms: 2, memoryBytes: 1024 * 1024 * 1024, cpus: 1.5 };

/** A fake podman API that records requests and answers from a script. */
function fakePodman(answer: (req: PodmanRequest) => PodmanResponse = okFor) {
  const calls: PodmanRequest[] = [];
  const transport = async (req: PodmanRequest) => {
    calls.push(req);
    return answer(req);
  };
  return { calls, transport };
}

function okFor(req: PodmanRequest): PodmanResponse {
  if (req.path.startsWith('/containers/create')) return { status: 201 };
  if (req.path.endsWith('/start')) return { status: 204 };
  if (req.path.endsWith('/stop?timeout=10')) return { status: 204 };
  if (req.method === 'DELETE') return { status: 204 };
  return { status: 500 };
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
  // Engine mount is read-only and the only mount.
  assert.deepEqual(body.mounts, [
    { type: 'volume', source: 'playhall-openbor-engine', destination: '/opt/openbor', options: ['ro'] },
  ]);
});

test('start creates then starts a container with the limits', async () => {
  const fake = fakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  const { name } = await control.startRoom('room-1');
  assert.equal(name, 'playhall-openbor-room-1');
  assert.equal(fake.calls[0].method, 'POST');
  assert.equal(fake.calls[0].path, '/containers/create?name=playhall-openbor-room-1');
  assert.equal(fake.calls[1].path, '/containers/playhall-openbor-room-1/start');
  assert.deepEqual(control.runningRooms(), ['room-1']);
});

test('the room cap refuses a third room without calling podman', async () => {
  const fake = fakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await control.startRoom('room-2');
  const before = fake.calls.length;
  await assert.rejects(control.startRoom('room-3'), (e: unknown) => e instanceof RunnerError && e.code === 'room-cap');
  assert.equal(fake.calls.length, before);
});

test('a room already running is refused', async () => {
  const fake = fakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'already-running');
});

test('concurrent starts cannot both pass the cap', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const fake = fakePodman(() => ({ status: 201 }));
  const slow = async (req: PodmanRequest) => {
    if (req.path.startsWith('/containers/create')) await gate;
    return fake.transport(req);
  };
  const control = new RunnerControl(slow, { ...LIMITS, maxRooms: 1 });
  const first = control.startRoom('room-1');
  await assert.rejects(control.startRoom('room-2'), (e: unknown) => e instanceof RunnerError && e.code === 'room-cap');
  release();
  await first.catch(() => undefined);
});

test('a failed create frees the slot and removes the half-made container', async () => {
  const fake = fakePodman((req) =>
    req.path.startsWith('/containers/create') ? { status: 500 } : { status: 204 },
  );
  const control = new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1 });
  await assert.rejects(control.startRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'podman');
  assert.deepEqual(control.runningRooms(), []);
  assert.equal(fake.calls.at(-1)?.method, 'DELETE');
  assert.equal(fake.calls.at(-1)?.path, '/containers/playhall-openbor-room-1?force=true');
});

test('stop stops and removes the room, then frees the slot', async () => {
  const fake = fakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await control.stopRoom('room-1');
  assert.deepEqual(control.runningRooms(), []);
  assert.equal(fake.calls.at(-2)?.path, '/containers/playhall-openbor-room-1/stop?timeout=10');
  assert.equal(fake.calls.at(-1)?.path, '/containers/playhall-openbor-room-1?force=true');
});

test('stopping a room that is not ours is refused without calling podman', async () => {
  const fake = fakePodman();
  const control = new RunnerControl(fake.transport, LIMITS);
  await assert.rejects(control.stopRoom('room-9'), (e: unknown) => e instanceof RunnerError && e.code === 'not-running');
  assert.equal(fake.calls.length, 0);
});

test('a failed stop keeps the slot so the room is not forgotten', async () => {
  let fail = true;
  const fake = fakePodman((req) =>
    fail && req.path.endsWith('/stop?timeout=10') ? { status: 500 } : okFor(req),
  );
  const control = new RunnerControl(fake.transport, LIMITS);
  await control.startRoom('room-1');
  await assert.rejects(control.stopRoom('room-1'), (e: unknown) => e instanceof RunnerError && e.code === 'podman');
  assert.deepEqual(control.runningRooms(), ['room-1']);
  fail = false;
  await control.stopRoom('room-1');
  assert.deepEqual(control.runningRooms(), []);
});

test('bad limits are refused at construction', () => {
  const fake = fakePodman();
  assert.throws(() => new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 0 }), RunnerError);
  assert.throws(() => new RunnerControl(fake.transport, { ...LIMITS, maxRooms: 1.5 }), RunnerError);
});
