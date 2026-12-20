import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appNameFor, parseSinks, routeDelayMs, untaggedRemoval, sinkNameFor, monitorOf, loadSinkCommand, unloadSinkCommand, parseModuleId, hasSource, parseSinkInputs, streamsToMove, sinkModules, isProcessAlive, pulseServerAddress, NullSink, type PactlRun } from './audio';

test('each runner gets its own sink, named after its display, and its monitor', () => {
  assert.equal(sinkNameFor(':99'), 'playhall_openbor_99');
  assert.equal(sinkNameFor(':7'), 'playhall_openbor_7');
  assert.notEqual(sinkNameFor(':1'), sinkNameFor(':2'));
  assert.equal(monitorOf('playhall_openbor_99'), 'playhall_openbor_99.monitor');
});

test('a display that is not :<number> is refused, so the sink name is always safe', () => {
  assert.throws(() => sinkNameFor('99'), /must look like :99/);
  assert.throws(() => sinkNameFor(':99; rm -rf'), /must look like :99/);
  assert.throws(() => sinkNameFor(':99 extra'), /must look like :99/);
});

test('the null sink is loaded with pactl as an argument list, with its name and its owner', () => {
  assert.deepEqual(loadSinkCommand('playhall_openbor_99', 4242), {
    file: 'pactl',
    args: [
      'load-module',
      'module-null-sink',
      'sink_name=playhall_openbor_99',
      'sink_properties="device.description=Playhall-OpenBOR playhall.owner_pid=4242"',
    ],
  });
});

test('the sink is removed by its module number, which must be digits', () => {
  assert.deepEqual(unloadSinkCommand('536870913'), { file: 'pactl', args: ['unload-module', '536870913'] });
  assert.throws(() => unloadSinkCommand('12; pactl'), /must be digits/);
  assert.throws(() => unloadSinkCommand(''), /must be digits/);
});

test('pactl prints the module number on its own line', () => {
  assert.equal(parseModuleId('536870913\n'), '536870913');
  assert.throws(() => parseModuleId('Failure: Module initialization failed\n'), /module number/);
  assert.throws(() => parseModuleId(''), /module number/);
});

test('the monitor is found by its exact name in the sources list', () => {
  const listing = '3\talsa_input.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le\tRUNNING\n9\tplayhall_openbor_99.monitor\tPipeWire\ts16le\tIDLE\n';
  assert.equal(hasSource(listing, 'playhall_openbor_99.monitor'), true);
  assert.equal(hasSource(listing, 'playhall_openbor_9.monitor'), false, 'a prefix is not a match');
  assert.equal(hasSource(listing, 'playhall_openbor_99'), false, 'the sink itself is not its monitor');
});

// Two playing streams in the long `pactl list sink-inputs` form.
const SINK_INPUTS = `Sink Input #263873
	Driver Name: PipeWire
	Sink: 264017
	Properties:
	\tapplication.name = "Spotify"
	\tapplication.process.id = "2215"

Sink Input #265985
	Driver Name: PipeWire
	Sink: 264017
	Properties:
	\tapplication.name = "OpenBOR"
	\tapplication.process.id = "9413"
`;

test('the long sink-input listing is read into streams with their sink and process', () => {
  assert.deepEqual(parseSinkInputs(SINK_INPUTS), [
    { index: '263873', sink: '264017', pid: '2215' },
    { index: '265985', sink: '264017', pid: '9413' },
  ]);
  assert.deepEqual(parseSinkInputs(''), []);
});

test('only the engine\'s streams that are not yet on the runner sink are moved', () => {
  const inputs = parseSinkInputs(SINK_INPUTS);
  assert.deepEqual(streamsToMove(inputs, 9413, '266188'), ['265985'], 'on the default sink, so it moves');
  assert.deepEqual(streamsToMove(inputs, 2215, '266188'), ['263873'], 'only the asked-for process is chosen');
  assert.deepEqual(streamsToMove(inputs, 9413, '264017'), [], 'already on that sink, nothing to move');
  assert.deepEqual(streamsToMove(inputs, 1, '266188'), []);
});

test('a same-name null sink is listed with the pid of the runner that loaded it', () => {
  const listing = [
    '536870916\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="device.description=Playhall-OpenBOR playhall.owner_pid=4242"',
    '536870917\tmodule-null-sink\tsink_name=playhall_openbor_9 sink_properties="playhall.owner_pid=4243"',
    '536870918\tmodule-stream-restore\t',
    '536870919\tmodule-null-sink\tsink_name=playhall_openbor_99',
  ].join('\n');
  assert.deepEqual(sinkModules(listing, 'playhall_openbor_99'), [
    { id: '536870916', ownerPid: 4242 },
    { id: '536870919', ownerPid: null },
  ]);
  assert.deepEqual(sinkModules('', 'playhall_openbor_99'), []);
});

test('a process is alive until it exits; EPERM counts as alive', () => {
  assert.equal(isProcessAlive(process.pid), true);
  const exited = spawnSync(process.execPath, ['-e', '']).pid as number;
  assert.equal(isProcessAlive(exited), false);
});

// A fake pactl that keeps null-sink modules in memory, so the sink rules run
// without a sound server. It records every call.
function fakePactl() {
  const modules = new Map<string, string>(); // module id -> its arguments
  const calls: string[][] = [];
  let next = 536870913;
  const run: PactlRun = async (args) => {
    calls.push(args);
    if (args[0] === 'list' && args[2] === 'modules') {
      return [...modules].map(([id, a]) => `${id}\tmodule-null-sink\t${a}`).join('\n');
    }
    if (args[0] === 'list' && args[2] === 'sources') {
      return [...modules.values()]
        .map((a) => `1\t${a.split(' ')[0].replace('sink_name=', '')}.monitor\tPipeWire`)
        .join('\n');
    }
    if (args[0] === 'load-module') {
      const id = String(next++);
      modules.set(id, args.slice(2).join(' '));
      return `${id}\n`;
    }
    if (args[0] === 'unload-module') {
      modules.delete(args[1]);
      return '';
    }
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
  return { run, modules, calls };
}

test('a live runner\'s sink survives a second runner on the same display', async () => {
  const pactl = fakePactl();
  // Stands in for the first runner: a process that is still running.
  const firstRunner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const first = new NullSink(':99', firstRunner.pid as number, pactl.run);
    await first.load();
    const [firstId] = [...pactl.modules.keys()];

    // The second runner is this test process; it is on the same display, :99.
    const second = new NullSink(':99', process.pid, pactl.run);
    await assert.rejects(second.load(), /belongs to a runner that is still running/);

    assert.deepEqual([...pactl.modules.keys()], [firstId], 'only the first runner\'s sink is loaded');
    assert.equal(
      pactl.calls.some((call) => call[0] === 'unload-module'),
      false,
      'nothing was unloaded, so the first runner\'s sink and its monitor stay',
    );
    assert.equal(second.monitor, 'playhall_openbor_99.monitor');
    await second.stop();
    assert.deepEqual([...pactl.modules.keys()], [firstId], 'refused runner stopping does not remove the first sink');
  } finally {
    firstRunner.kill();
  }
});

test('a leftover sink whose runner has stopped is replaced by the next runner', async () => {
  const pactl = fakePactl();
  const stopped = spawnSync(process.execPath, ['-e', '']).pid as number;
  const old = new NullSink(':99', stopped, pactl.run);
  await old.load();
  const [oldId] = [...pactl.modules.keys()];

  const next = new NullSink(':99', process.pid, pactl.run);
  await next.load();
  assert.equal(pactl.modules.has(oldId), false, 'the stopped runner\'s sink was removed');
  assert.equal(pactl.modules.size, 1, 'exactly one sink is loaded, the new one');
  assert.match([...pactl.modules.values()][0], new RegExp(`playhall.owner_pid=${process.pid}`));
});

test('a same-name sink with no owner tag is left alone, and the error says which command to run', async () => {
  const pactl = fakePactl();
  pactl.modules.set('536870900', 'sink_name=playhall_openbor_99');
  const runner = new NullSink(':99', process.pid, pactl.run);
  await assert.rejects(runner.load(), /no owner tag.*was not removed.*pactl unload-module 536870900/);

  assert.deepEqual([...pactl.modules.keys()], ['536870900'], 'the untagged sink is still loaded');
  assert.equal(
    pactl.calls.some((call) => call[0] === 'unload-module' || call[0] === 'load-module'),
    false,
    'nothing was unloaded and no duplicate was loaded',
  );
  await runner.stop();
  assert.deepEqual([...pactl.modules.keys()], ['536870900'], 'a refused runner stopping does not remove it either');
});

test('every untagged same-name sink is named in the error, and a tagged sink of another display is ignored', async () => {
  const pactl = fakePactl();
  pactl.modules.set('11', 'sink_name=playhall_openbor_99');
  pactl.modules.set('12', 'sink_name=playhall_openbor_99');
  pactl.modules.set('13', 'sink_name=playhall_openbor_7');
  const runner = new NullSink(':99', process.pid, pactl.run);
  await assert.rejects(runner.load(), /pactl unload-module 11 and pactl unload-module 12/);
  assert.equal(pactl.modules.size, 3);
});

// A fake pactl for the routing loop: it lists one sink and one OpenBOR stream on
// the default sink, and fails the calls the test asks it to.
function routingPactl(fail: (call: string[], count: number) => Error | null) {
  const moved: string[] = [];
  const calls: string[][] = [];
  let count = 0;
  const run: PactlRun = async (args) => {
    calls.push(args);
    count++;
    const error = fail(args, count);
    if (error) throw error;
    if (args[0] === 'list' && args[1] === 'sinks') return 'Sink #7\n\tName: playhall_openbor_99\n\tOwner Module: 536870913\n';
    if (args[0] === 'list' && args[1] === 'sink-inputs') {
      return moved.includes('55') ? '' : 'Sink Input #55\n\tSink: 3\n\tProperties:\n\t\tapplication.process.id = "9413"\n';
    }
    if (args[0] === 'move-sink-input') {
      moved.push(args[1]);
      return '';
    }
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
  return { run, moved, calls };
}

// Stops the sink after the given number of milliseconds, standing in for the runner shutting down.
function stopAfter(sink: NullSink, ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(() => void sink.stop().then(resolve), ms));
}

test('one failed pactl call does not end routing: it is reported and the next pass moves the stream', async () => {
  let listCalls = 0;
  const pactl = routingPactl((call) => {
    if (call[0] === 'list' && call[1] === 'sink-inputs' && ++listCalls === 2) return new Error('pactl timed out');
    return null;
  });
  const sink = new NullSink(':99', process.pid, pactl.run);
  const errors: string[] = [];
  const moves: number[] = [];
  const stop = stopAfter(sink, 60);
  // Sound server is fine on pass 1 (nothing to move yet is fine), fails on pass 2, recovers after.
  const total = await sink.routeProcess(9413, (n) => moves.push(n), 5, (message) => errors.push(message));
  await stop;

  assert.deepEqual(errors, ['pactl timed out'], 'the failure was reported once');
  assert.equal(total, 1, 'the stream was moved on a later pass');
  assert.deepEqual(moves, [1]);
  assert.deepEqual(pactl.moved, ['55']);
});

test('a failed move-sink-input is retried on the next pass and counted once it works', async () => {
  let moveCalls = 0;
  const pactl = routingPactl((call) => {
    if (call[0] === 'move-sink-input' && ++moveCalls === 1) return new Error('Failure: Invalid argument');
    return null;
  });
  const sink = new NullSink(':99', process.pid, pactl.run);
  const errors: string[] = [];
  const stop = stopAfter(sink, 60);
  const total = await sink.routeProcess(9413, undefined, 5, (message) => errors.push(message));
  await stop;

  assert.deepEqual(errors, ['Failure: Invalid argument']);
  assert.equal(total, 1, 'only the successful move is counted');
  assert.equal(moveCalls, 2, 'the failed move was tried again');
});

test('a pactl that keeps failing is reported once per distinct message, and routing keeps watching until stop', async () => {
  const pactl = routingPactl((call) => (call[0] === 'list' && call[1] === 'sink-inputs' ? new Error('Connection refused') : null));
  const sink = new NullSink(':99', process.pid, pactl.run);
  const errors: string[] = [];
  const stop = stopAfter(sink, 60);
  const total = await sink.routeProcess(9413, undefined, 5, (message) => errors.push(message));
  await stop;

  assert.deepEqual(errors, ['Connection refused'], 'one line, not one per pass');
  assert.equal(total, 0);
  assert.ok(pactl.calls.filter((call) => call[1] === 'sink-inputs').length > 3, 'it kept trying after the failures');
});

test('a failure that clears and comes back is reported again', async () => {
  let listCalls = 0;
  const pactl = routingPactl((call) => {
    if (call[0] === 'list' && call[1] === 'sink-inputs') {
      listCalls++;
      if (listCalls === 1 || listCalls === 4) return new Error('pactl timed out');
    }
    return null;
  });
  const sink = new NullSink(':99', process.pid, pactl.run);
  const errors: string[] = [];
  const stop = stopAfter(sink, 80);
  await sink.routeProcess(9413, undefined, 5, (message) => errors.push(message));
  await stop;
  assert.deepEqual(errors, ['pactl timed out', 'pactl timed out']);
});

test('the app name is per runner and has no underscores to clash with the sink name', () => {
  assert.equal(appNameFor('playhall_openbor_99'), 'playhall-openbor-99');
  assert.notEqual(appNameFor(sinkNameFor(':1')), appNameFor(sinkNameFor(':2')));
});

test('the long sink listing gives each sink with the module that loaded it', () => {
  const listing = 'Sink #264017\n\tName: bluez_output.41\n\tOwner Module: 4294967295\nSink #325211\n\tState: SUSPENDED\n\tName: playhall_openbor_99\n\tOwner Module: 536870917\n';
  assert.deepEqual(parseSinks(listing), [
    { index: '264017', name: 'bluez_output.41', ownerModule: '4294967295' },
    { index: '325211', name: 'playhall_openbor_99', ownerModule: '536870917' },
  ]);
  assert.deepEqual(parseSinks(''), []);
});

test('the untagged-sink command to run is the exact unload for that module', () => {
  assert.equal(untaggedRemoval('536870900'), 'pactl unload-module 536870900');
});

test('routing checks often in the first moments and settles to the steady rate', () => {
  assert.equal(routeDelayMs(0), 50);
  assert.equal(routeDelayMs(1999), 50);
  assert.equal(routeDelayMs(2000), 250);
  assert.equal(routeDelayMs(60_000), 250);
  assert.equal(routeDelayMs(0, 5), 5, 'a steady rate shorter than the start-up one wins');
});

test('streams are moved to the sink by its number, not by a name that two sinks could share', async () => {
  const pactl = routingPactl(() => null);
  const sink = new NullSink(':99', process.pid, pactl.run);
  const stop = stopAfter(sink, 40);
  await sink.routeProcess(9413, undefined, 5);
  await stop;
  const move = pactl.calls.find((call) => call[0] === 'move-sink-input');
  assert.deepEqual(move, ['move-sink-input', '55', '7']);
});

test('with two same-name sinks listed, routing picks the one this runner loaded', async () => {
  // The other runner's sink is #5 (module 100); this runner's is #7 (the module it loaded).
  let loadedModule = '';
  const calls: string[][] = [];
  const run: PactlRun = async (args) => {
    calls.push(args);
    if (args[0] === 'list' && args[2] === 'modules') return loadedModule ? `${loadedModule}\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="playhall.owner_pid=${process.pid}"` : '';
    if (args[0] === 'load-module') {
      loadedModule = '200';
      return '200\n';
    }
    if (args[0] === 'list' && args[2] === 'sources') return '1\tplayhall_openbor_99.monitor\tPipeWire\n';
    if (args[0] === 'list' && args[1] === 'sinks') {
      return 'Sink #5\n\tName: playhall_openbor_99\n\tOwner Module: 100\nSink #7\n\tName: playhall_openbor_99\n\tOwner Module: 200\n';
    }
    // The engine's stream already sits on the other runner's sink #5, so a wrong pick (#5) would move nothing.
    if (args[0] === 'list' && args[1] === 'sink-inputs') return 'Sink Input #55\n\tSink: 5\n\tProperties:\n\t\tapplication.process.id = "9413"\n';
    if (args[0] === 'move-sink-input') return '';
    if (args[0] === 'unload-module') return '';
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
  const sink = new NullSink(':99', process.pid, run);
  await sink.load();
  const stop = stopAfter(sink, 40);
  await sink.routeProcess(9413, undefined, 5);
  await stop;
  assert.deepEqual(calls.find((call) => call[0] === 'move-sink-input'), ['move-sink-input', '55', '7'], 'moved onto its own sink #7');
});

// Lets each pactl call yield, so two runners that start together interleave their steps.
function slowed(run: PactlRun): PactlRun {
  return async (args) => {
    await new Promise((resolve) => setImmediate(resolve));
    const out = await run(args);
    await new Promise((resolve) => setImmediate(resolve));
    return out;
  };
}

test('two runners starting at the same moment: one keeps the sink, the other backs off and removes only its own', async () => {
  const pactl = fakePactl();
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const a = new NullSink(':99', other.pid as number, slowed(pactl.run));
    const b = new NullSink(':99', process.pid, slowed(pactl.run));
    const results = await Promise.allSettled([a.load(), b.load()]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, 'exactly one runner keeps the sink');
    assert.equal(rejected.length, 1);
    assert.match(String(rejected[0].reason), /same moment/);
    assert.equal(pactl.modules.size, 1, 'one sink is left');
    const [survivorId] = [...pactl.modules.keys()];
    const loads = pactl.calls.filter((call) => call[0] === 'load-module').length;
    assert.equal(loads, 2, 'both did load, so this really was the same-moment case');
    assert.equal(
      pactl.calls.filter((call) => call[0] === 'unload-module').length,
      1,
      'only the loser unloaded, and only its own module',
    );
    // The survivor is the one that loaded first (the lower module number): both runners agree on that.
    assert.ok(Number(survivorId) < Number(pactl.calls.find((c) => c[0] === 'unload-module')?.[1]), 'the loser held the later module');
  } finally {
    other.kill();
  }
});

test('a runner that lost the same-moment race stops cleanly without touching the winner\'s sink', async () => {
  const pactl = fakePactl();
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const a = new NullSink(':99', other.pid as number, slowed(pactl.run));
    const b = new NullSink(':99', process.pid, slowed(pactl.run));
    const results = await Promise.allSettled([a.load(), b.load()]);
    const [survivorId] = [...pactl.modules.keys()];
    const loser = results[0].status === 'rejected' ? a : b;
    await loser.stop();
    loser.stopNow();
    assert.deepEqual([...pactl.modules.keys()], [survivorId], 'the winner\'s sink is still there');
  } finally {
    other.kill();
  }
});

test('with no stream from the engine, routing says so once and keeps watching', async () => {
  const pactl = routingPactl(() => null);
  // The engine's stream belongs to another process, so nothing from pid 1234 ever appears.
  const sink = new NullSink(':99', process.pid, pactl.run);
  let notices = 0;
  const stop = stopAfter(sink, 80);
  await sink.routeProcess(1234, undefined, 5, undefined, { silentAfterMs: 20, onNoStream: () => notices++ });
  await stop;
  assert.equal(notices, 1, 'one notice, not one per pass');
  assert.equal(pactl.moved.length, 0, 'a process that is not the engine is never moved');
});

test('no notice once the engine has opened a stream, even a moved one', async () => {
  const pactl = routingPactl(() => null);
  const sink = new NullSink(':99', process.pid, pactl.run);
  let notices = 0;
  const stop = stopAfter(sink, 80);
  await sink.routeProcess(9413, undefined, 5, undefined, { silentAfterMs: 20, onNoStream: () => notices++ });
  await stop;
  assert.equal(notices, 0);
});

test('routing says when pactl is working again after a failure', async () => {
  let listCalls = 0;
  const pactl = routingPactl((call) => (call[0] === 'list' && call[1] === 'sink-inputs' && ++listCalls === 1 ? new Error('pactl timed out') : null));
  const sink = new NullSink(':99', process.pid, pactl.run);
  const events: string[] = [];
  const stop = stopAfter(sink, 60);
  await sink.routeProcess(9413, undefined, 5, (m) => events.push(`error:${m}`), { onRecovered: () => events.push('recovered') });
  await stop;
  assert.deepEqual(events, ['error:pactl timed out', 'recovered']);
});

test('a different failure while already failing is reported too', async () => {
  let n = 0;
  const pactl = routingPactl((call) => {
    if (call[0] === 'list' && call[1] === 'sink-inputs') {
      n++;
      if (n === 1) return new Error('pactl timed out');
      if (n === 2) return new Error('Connection refused');
    }
    return null;
  });
  const sink = new NullSink(':99', process.pid, pactl.run);
  const errors: string[] = [];
  const stop = stopAfter(sink, 60);
  await sink.routeProcess(9413, undefined, 5, (m) => errors.push(m));
  await stop;
  assert.deepEqual(errors, ['pactl timed out', 'Connection refused']);
});

// A pactl whose module list shows `appearing` only on the second look (after this
// runner has loaded), as when another module loads between the two looks.
function pactlWithLateModule(appearing: string) {
  const calls: string[][] = [];
  let listings = 0;
  let loaded = false;
  const run: PactlRun = async (args) => {
    calls.push(args);
    if (args[0] === 'list' && args[2] === 'modules') {
      listings++;
      const mine = loaded ? '200\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="playhall.owner_pid=1"\n' : '';
      return listings >= 2 ? `${appearing}\n${mine}` : mine;
    }
    if (args[0] === 'load-module') {
      loaded = true;
      return '200\n';
    }
    if (args[0] === 'list' && args[2] === 'sources') return '1\tplayhall_openbor_99.monitor\tPipeWire\n';
    if (args[0] === 'unload-module') return '';
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
  return { run, calls };
}

test('a same-name sink whose owner stopped, appearing between the two looks, is unloaded and this runner keeps its sink', async () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid as number;
  // Module 150 is earlier than this runner's 200, so without the unload this runner would back off.
  const pactl = pactlWithLateModule(
    `150\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="playhall.owner_pid=${dead}"`,
  );
  const sink = new NullSink(':99', process.pid, pactl.run);
  await sink.load();
  assert.deepEqual(
    pactl.calls.filter((call) => call[0] === 'unload-module'),
    [['unload-module', '150']],
    'only the stopped runner\'s module was removed',
  );
});

test('an untagged same-name sink with a lower module number appearing between the two looks gets the untagged message and its command', async () => {
  const pactl = pactlWithLateModule('150\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="device.description=Playhall-OpenBOR"');
  const sink = new NullSink(':99', process.pid, pactl.run);
  await assert.rejects(
    sink.load(),
    (err: Error) =>
      /no owner tag/.test(err.message) && /pactl unload-module 150/.test(err.message) && !/same moment/.test(err.message),
  );
  assert.deepEqual(
    pactl.calls.filter((call) => call[0] === 'unload-module'),
    [['unload-module', '200']],
    'this runner removed only its own module; the untagged one is left alone',
  );
});

test('a live runner\'s sink with a lower module number appearing between the two looks is still the same-moment case', async () => {
  const pactl = pactlWithLateModule(
    `150\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="playhall.owner_pid=${process.pid}"`,
  );
  const sink = new NullSink(':99', process.pid, pactl.run);
  await assert.rejects(sink.load(), /same moment/);
});

// Routing with a sink listing the test chooses, to see which sink number is used.
function listingPactl(sinksListing: string) {
  const calls: string[][] = [];
  const run: PactlRun = async (args) => {
    calls.push(args);
    if (args[0] === 'list' && args[2] === 'modules') return calls.some((c) => c[0] === 'load-module') ? '200\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="playhall.owner_pid=1"\n' : '';
    if (args[0] === 'load-module') return '200\n';
    if (args[0] === 'list' && args[2] === 'sources') return '1\tplayhall_openbor_99.monitor\tPipeWire\n';
    if (args[0] === 'list' && args[1] === 'sinks') return sinksListing;
    if (args[0] === 'list' && args[1] === 'sink-inputs') return 'Sink Input #55\n\tSink: 3\n\tProperties:\n\t\tapplication.process.id = "9413"\n';
    if (args[0] === 'move-sink-input' || args[0] === 'unload-module') return '';
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
  return { run, calls };
}

async function routeOnce(sink: NullSink): Promise<string[]> {
  const errors: string[] = [];
  const stop = stopAfter(sink, 40);
  await sink.routeProcess(9413, undefined, 5, (message) => errors.push(message));
  await stop;
  return errors;
}

test('a sound server that does not report Owner Module: the one sink with this name is used', async () => {
  const pactl = listingPactl('Sink #7\n\tName: playhall_openbor_99\n\tState: IDLE\n');
  const sink = new NullSink(':99', process.pid, pactl.run);
  await sink.load();
  assert.deepEqual(await routeOnce(sink), []);
  assert.deepEqual(pactl.calls.find((call) => call[0] === 'move-sink-input'), ['move-sink-input', '55', '7']);
});

test('without Owner Module and with two sinks of this name, routing refuses to guess and says why', async () => {
  const pactl = listingPactl('Sink #5\n\tName: playhall_openbor_99\nSink #7\n\tName: playhall_openbor_99\n');
  const sink = new NullSink(':99', process.pid, pactl.run);
  await sink.load();
  const errors = await routeOnce(sink);
  assert.equal(errors.length, 1, 'reported once');
  assert.match(errors[0], /does not say which module owns/);
  assert.equal(pactl.calls.some((call) => call[0] === 'move-sink-input'), false, 'nothing was moved to a guessed sink');
});

test('a single same-name sink that reports another module is not this runner\'s and is not used', async () => {
  const pactl = listingPactl('Sink #5\n\tName: playhall_openbor_99\n\tOwner Module: 100\n');
  const sink = new NullSink(':99', process.pid, pactl.run);
  await sink.load();
  const errors = await routeOnce(sink);
  assert.match(errors[0], /is not listed/);
  assert.equal(pactl.calls.some((call) => call[0] === 'move-sink-input'), false);
});

test('makeDefault sets this sink as the server default, by name', async () => {
  const pactl = fakePactl();
  const calls: string[][] = [];
  const sink = new NullSink(':99', process.pid, async (args) => {
    calls.push(args);
    return pactl.run(args.slice(0, 1)[0] === 'set-default-sink' ? ['list', 'short', 'modules'] : args);
  });
  await sink.load();
  await sink.makeDefault();
  assert.deepEqual(calls.at(-1), ['set-default-sink', 'playhall_openbor_99']);
});

test('a sound server address must be a local socket, so nothing is pointed at another host', () => {
  assert.equal(pulseServerAddress('unix:/tmp/phaud-abc/run/pulse/native'), 'unix:/tmp/phaud-abc/run/pulse/native');
  assert.throws(() => pulseServerAddress('tcp:example.com'), /unix:\/path/);
  assert.throws(() => pulseServerAddress('unix:/tmp/x; rm -rf'), /unix:\/path/);
  assert.throws(() => pulseServerAddress(''), /unix:\/path/);
});
