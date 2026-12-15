import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { sinkNameFor, monitorOf, loadSinkCommand, unloadSinkCommand, parseModuleId, hasSource, parseSinkInputs, streamsToMove, sinkModules, isProcessAlive, NullSink, type PactlRun } from './audio';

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
