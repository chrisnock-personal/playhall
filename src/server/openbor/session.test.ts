import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Session, childStoppable, type ChildLike, type Stoppable } from './session';

// A child process stand-in. Every signal and exit goes into a shared log, so a
// test can check the order across children and resources.
class FakeChild extends EventEmitter implements ChildLike {
  pid: number | undefined;
  private done = false;

  constructor(
    private readonly name: string,
    private readonly log: string[],
    private readonly options: { spawned?: boolean; exitsOnTerm?: boolean } = {},
  ) {
    super();
    this.pid = options.spawned === false ? undefined : 1000 + log.length;
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.log.push(`${this.name}:${signal}`);
    if (signal === 'SIGKILL' || (signal === 'SIGTERM' && this.options.exitsOnTerm)) {
      setImmediate(() => this.exit(null, signal));
    }
    return true;
  }

  exit(code: number | null = null, signal: NodeJS.Signals | null = null): void {
    if (this.done) return;
    this.done = true;
    this.log.push(`${this.name}:exit`);
    this.emit('exit', code, signal);
  }
}

function fakeSink(name: string, log: string[]): Stoppable {
  return {
    name,
    stop: async () => {
      log.push(`${name}:stop`);
    },
    stopNow: () => {
      log.push(`${name}:stopNow`);
    },
  };
}

test('stop releases keys first, then stops in reverse start order', async () => {
  const log: string[] = [];
  const session = new Session({ log: () => {}, beforeStop: async () => void log.push('keys') });
  session.add(fakeSink('audio sink', log));
  session.add(childStoppable('Xvfb', new FakeChild('Xvfb', log, { exitsOnTerm: true })));
  session.add(childStoppable('OpenBOR', new FakeChild('OpenBOR', log, { exitsOnTerm: true })));
  session.add(childStoppable('Capture', new FakeChild('Capture', log, { exitsOnTerm: true })));

  await session.stop();

  assert.deepEqual(log, [
    'keys',
    'Capture:SIGTERM',
    'Capture:exit',
    'OpenBOR:SIGTERM',
    'OpenBOR:exit',
    'Xvfb:SIGTERM',
    'Xvfb:exit',
    'audio sink:stop',
  ]);
});

test('a child that ignores SIGTERM is killed after the grace period', async () => {
  const log: string[] = [];
  const session = new Session({ log: () => {} });
  session.add(childStoppable('Stubborn', new FakeChild('Stubborn', log), 20));

  await session.stop();

  assert.deepEqual(log, ['Stubborn:SIGTERM', 'Stubborn:SIGKILL', 'Stubborn:exit']);
});

test('a child that never spawned is not signalled and does not hang the stop', async () => {
  const log: string[] = [];
  const session = new Session({ log: () => {} });
  session.add(childStoppable('Xvfb', new FakeChild('Xvfb', log, { spawned: false })));

  await session.stop();

  assert.deepEqual(log, []);
});

test('a child that already exited is not signalled again', async () => {
  const log: string[] = [];
  const session = new Session({ log: () => {} });
  const engine = new FakeChild('OpenBOR', log, { exitsOnTerm: true });
  session.add(childStoppable('OpenBOR', engine));
  engine.exit(0);

  await session.stop();

  assert.deepEqual(log, ['OpenBOR:exit']);
});

test('stop runs once: a second call gets the same promise and sends no more signals', async () => {
  const log: string[] = [];
  const session = new Session({ log: () => {} });
  session.add(childStoppable('Xvfb', new FakeChild('Xvfb', log, { exitsOnTerm: true })));

  const first = session.stop();
  const second = session.stop();
  assert.equal(first, second);
  await first;

  assert.deepEqual(log, ['Xvfb:SIGTERM', 'Xvfb:exit']);
  assert.equal(session.isStopping, true);
});

test('one resource that fails to stop does not keep the others running', async () => {
  const log: string[] = [];
  const messages: string[] = [];
  const session = new Session({ log: (line) => messages.push(line) });
  session.add(fakeSink('audio sink', log));
  session.add({
    name: 'broken',
    stop: async () => {
      throw new Error('boom');
    },
    stopNow: () => {},
  });
  session.add(childStoppable('Xvfb', new FakeChild('Xvfb', log, { exitsOnTerm: true })));

  await session.stop();

  assert.deepEqual(log, ['Xvfb:SIGTERM', 'Xvfb:exit', 'audio sink:stop']);
  assert.deepEqual(messages, ['broken did not stop cleanly: boom']);
});

test('a failing key release is logged and the children still stop', async () => {
  const log: string[] = [];
  const messages: string[] = [];
  const session = new Session({
    log: (line) => messages.push(line),
    beforeStop: async () => {
      throw new Error('no display');
    },
  });
  session.add(childStoppable('Xvfb', new FakeChild('Xvfb', log, { exitsOnTerm: true })));

  await session.stop();

  assert.deepEqual(log, ['Xvfb:SIGTERM', 'Xvfb:exit']);
  assert.deepEqual(messages, ['Releasing keys failed: no display']);
});

test('stopNow (process exit) kills what is still running, last started first, synchronously', () => {
  const log: string[] = [];
  const session = new Session({ log: () => {} });
  const xvfb = new FakeChild('Xvfb', log);
  session.add(fakeSink('audio sink', log));
  session.add(childStoppable('Xvfb', xvfb));
  session.add(childStoppable('OpenBOR', new FakeChild('OpenBOR', log)));
  const finished = new FakeChild('Capture', log);
  session.add(childStoppable('Capture', finished));
  finished.exit(0);
  log.length = 0;

  session.stopNow();

  assert.deepEqual(log, ['OpenBOR:SIGKILL', 'Xvfb:SIGKILL', 'audio sink:stopNow']);
});

test('isStopping is false until a stop starts', async () => {
  const session = new Session({ log: () => {} });
  assert.equal(session.isStopping, false);
  await session.stop();
  assert.equal(session.isStopping, true);
});
