import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INPUT_TOPIC, MAX_INPUT_BYTES, inputFromData, livekitEnabled, parseSeats, publishConfigFromEnv, toWsUrl } from './publish';

const LK = { LIVEKIT_URL: 'http://127.0.0.1:7880', LIVEKIT_API_KEY: 'key', LIVEKIT_API_SECRET: 'x'.repeat(32) };
const env = (extra: Record<string, string> = {}) => ({ OPENBOR_LIVEKIT: '1', OPENBOR_ROOM: 'ABC123', ...LK, ...extra });
const bytes = (text: string) => new TextEncoder().encode(text);

test('publishing is off unless OPENBOR_LIVEKIT is exactly 1', () => {
  assert.equal(livekitEnabled({}), false);
  assert.equal(livekitEnabled({ OPENBOR_LIVEKIT: 'true' }), false);
  assert.equal(livekitEnabled({ OPENBOR_LIVEKIT: '1' }), true);
  assert.match(publishConfigFromEnv(':99', {}) as string, /OPENBOR_LIVEKIT=1/);
});

test('seats map player identities to slots 1-4', () => {
  const seats = parseSeats('1=u-1, 2=u-2,4=user@example');
  assert.ok(seats instanceof Map);
  assert.deepEqual([...seats], [['u-1', 1], ['u-2', 2], ['user@example', 4]]);
  assert.deepEqual([...(parseSeats(undefined) as Map<string, number>)], [], 'no seats: a picture nobody can play');
});

test('bad seats are refused with a reason', () => {
  assert.match(parseSeats('u-1') as string, /isn't slot=identity/);
  assert.match(parseSeats('5=u-1') as string, /isn't slot=identity/);
  assert.match(parseSeats('1=u 1') as string, /characters/);
  assert.match(parseSeats('1=openbor:99') as string, /device/);
  assert.match(parseSeats('1=camera:abc') as string, /device/);
  assert.match(parseSeats('1=a,1=b') as string, /given twice/);
  assert.match(parseSeats('1=a,2=a') as string, /two slots/);
});

test('the LiveKit URL becomes its WebSocket form', () => {
  assert.equal(toWsUrl('http://127.0.0.1:7880'), 'ws://127.0.0.1:7880');
  assert.equal(toWsUrl('https://media.example'), 'wss://media.example');
  assert.equal(toWsUrl('wss://media.example'), 'wss://media.example');
});

test('the settings come from the environment, with the runner named after its display', () => {
  const cfg = publishConfigFromEnv(':97', env({ OPENBOR_SEATS: '1=u-1', OPENBOR_FPS: '30' }));
  assert.ok(typeof cfg !== 'string', cfg as string);
  assert.equal(cfg.code, 'ABC123');
  assert.equal(cfg.runner, '97');
  assert.equal(cfg.wsUrl, 'ws://127.0.0.1:7880');
  assert.equal(cfg.fps, 30);
  assert.equal(cfg.seats.get('u-1'), 1);
  assert.equal((publishConfigFromEnv(':97', env()) as { fps: number }).fps, 60, '60 fps by default');
});

test('missing or wrong settings give a reason, not a half-working publisher', () => {
  assert.match(publishConfigFromEnv(':97', { OPENBOR_LIVEKIT: '1', OPENBOR_ROOM: 'ABC123' }) as string, /LIVEKIT_URL/);
  assert.match(publishConfigFromEnv(':97', env({ OPENBOR_ROOM: '' })) as string, /OPENBOR_ROOM/);
  assert.match(publishConfigFromEnv(':97', env({ OPENBOR_ROOM: 'a/b' })) as string, /OPENBOR_ROOM/);
  assert.match(publishConfigFromEnv('host:97', env()) as string, /isn't of the form :N/);
  assert.match(publishConfigFromEnv(':97', env({ OPENBOR_FPS: '120' })) as string, /OPENBOR_FPS/);
  assert.match(publishConfigFromEnv(':97', env({ OPENBOR_SEATS: '9=x' })) as string, /OPENBOR_SEATS/);
});

test('a seated player’s buttons become their input, on their own slot', () => {
  const seats = new Map([['u-2', 2 as const]]);
  assert.deepEqual(inputFromData(seats, 'u-2', INPUT_TOPIC, bytes('{"buttons":["jump","left"]}')), { slot: 2, buttons: ['jump', 'left'] });
  assert.deepEqual(inputFromData(seats, 'u-2', INPUT_TOPIC, bytes('{"buttons":[]}')), { slot: 2, buttons: [] }, 'letting go');
  assert.deepEqual(
    inputFromData(seats, 'u-2', INPUT_TOPIC, bytes('{"slot":1,"buttons":["attack"]}')),
    { slot: 2, buttons: ['attack'] },
    'a slot in the message is ignored: nobody can press another seat’s buttons',
  );
});

test('anything else is ignored', () => {
  const seats = new Map([['u-1', 1 as const]]);
  const ok = bytes('{"buttons":["jump"]}');
  assert.equal(inputFromData(seats, 'stranger', INPUT_TOPIC, ok), null, 'not seated');
  assert.equal(inputFromData(seats, undefined, INPUT_TOPIC, ok), null, 'no sender (the server)');
  assert.equal(inputFromData(seats, 'u-1', 'chat', ok), null, 'another topic');
  assert.equal(inputFromData(seats, 'u-1', undefined, ok), null, 'no topic');
  assert.equal(inputFromData(seats, 'u-1', INPUT_TOPIC, bytes(`{"buttons":["jump"],"pad":"${'x'.repeat(MAX_INPUT_BYTES)}"}`)), null, 'too big');
  assert.equal(inputFromData(seats, 'u-1', INPUT_TOPIC, bytes('{buttons')), null, 'not JSON');
  assert.equal(inputFromData(seats, 'u-1', INPUT_TOPIC, bytes('null')), null);
  assert.equal(inputFromData(seats, 'u-1', INPUT_TOPIC, bytes('{"buttons":["fly"]}')), null, 'unknown button');
});

test('a payload that is a view into a bigger buffer is read from its own bytes only', () => {
  const seats = new Map([['u-1', 1 as const]]);
  const whole = bytes('XXXX{"buttons":["start"]}YYYY');
  assert.deepEqual(inputFromData(seats, 'u-1', INPUT_TOPIC, whole.subarray(4, whole.length - 4)), { slot: 1, buttons: ['start'] });
});
