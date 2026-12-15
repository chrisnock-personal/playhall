import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sinkNameFor, monitorOf, loadSinkCommand, unloadSinkCommand, parseModuleId, hasSource, parseSinkInputs, streamsToMove, staleSinkModules } from './audio';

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

test('the null sink is loaded with pactl as an argument list, with its name', () => {
  assert.deepEqual(loadSinkCommand('playhall_openbor_99'), {
    file: 'pactl',
    args: ['load-module', 'module-null-sink', 'sink_name=playhall_openbor_99', 'sink_properties=device.description=Playhall-OpenBOR'],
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

test('a leftover null sink with the same name is found, other modules are not', () => {
  const listing = [
    '536870916\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties=device.description=Playhall-OpenBOR',
    '536870917\tmodule-null-sink\tsink_name=playhall_openbor_9\tsink_properties=x',
    '536870918\tmodule-stream-restore\t',
    '536870919\tmodule-null-sink\tsink_name=playhall_openbor_99',
  ].join('\n');
  assert.deepEqual(staleSinkModules(listing, 'playhall_openbor_99'), ['536870916', '536870919']);
  assert.deepEqual(staleSinkModules('', 'playhall_openbor_99'), []);
});
