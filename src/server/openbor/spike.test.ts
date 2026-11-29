import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spikeEnabled, spikeConfigFromEnv, xvfbCommand, engineCommand, keyCommand } from './spike';

test('the OpenBOR spike is off unless the flag is set', () => {
  assert.equal(spikeEnabled({}), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: '0' }), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: 'true' }), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: '1' }), true);
  assert.match(String(spikeConfigFromEnv({})), /Set PLAYHALL_OPENBOR_SPIKE=1/);
});

test('the spike needs an engine path and sane screen sizes', () => {
  const base = { PLAYHALL_OPENBOR_SPIKE: '1' };
  assert.match(String(spikeConfigFromEnv(base)), /OPENBOR_BIN/);
  assert.match(String(spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_WIDTH: '100' })), /whole numbers/);
  assert.match(String(spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_HEIGHT: '1.5' })), /whole numbers/);
  const config = spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_ARGS: '-v  -x' });
  assert.deepEqual(config, {
    display: ':99',
    width: 640,
    height: 480,
    engineBin: '/opt/openbor',
    engineArgs: ['-v', '-x'],
  });
});

test('commands never go through a shell and target the virtual display', () => {
  const config = { display: ':99', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [] };
  assert.deepEqual(xvfbCommand(config), {
    file: 'Xvfb',
    args: [':99', '-screen', '0', '640x480x24', '-nolisten', 'tcp'],
  });
  assert.equal(engineCommand(config).env?.DISPLAY, ':99');
  assert.deepEqual(keyCommand(':99', 'Up', true), { file: 'xdotool', args: ['keydown', '--', 'Up'], env: { DISPLAY: ':99' } });
  assert.deepEqual(keyCommand(':99', '-x', false).args, ['keyup', '--', '-x'], 'a key name starting with - stays a key');
});
