import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrackSource } from 'livekit-server-sdk';
import { CAMERA_PREFIX, GameRunners, MediaSync, cameraPermission, cameraToken, gamePermission, gameToken, mediaPermission, mediaRoomName, mediaToken, publishSources } from './media';
import { Auth } from './auth';

const cfg = { url: 'http://livekit:7880', apiKey: 'key', apiSecret: 'x'.repeat(32) };
const grantOf = async (r: { listen: boolean; talk: boolean; video: boolean; share?: boolean }) => {
  const jwt = await mediaToken(cfg, { code: 'ABC123', channel: 'table', userId: 'u1', name: 'Sam', ...r });
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).video;
};

test('publish sources: microphone when you may talk, the camera only with video', () => {
  assert.deepEqual(publishSources({ talk: false, video: false }), []);
  assert.deepEqual(publishSources({ talk: true, video: false }), [TrackSource.MICROPHONE], 'never empty when talking: LiveKit reads [] as anything');
  assert.deepEqual(publishSources({ talk: true, video: true }), [TrackSource.MICROPHONE, TrackSource.CAMERA]);
  assert.deepEqual(mediaPermission({ listen: true, talk: false, video: false }), { canSubscribe: true, canPublish: false, canPublishSources: [], canPublishData: false });
});

test('tokens carry the rights: a watcher can talk but not send the camera', async () => {
  const watcher = await grantOf({ listen: true, talk: true, video: false });
  assert.equal(watcher.room, 'ABC123:table');
  assert.equal(watcher.canPublish, true);
  assert.equal(watcher.canSubscribe, true);
  assert.deepEqual(watcher.canPublishSources, ['microphone']);
  const player = await grantOf({ listen: true, talk: true, video: true });
  assert.deepEqual(player.canPublishSources, ['microphone', 'camera']);
  const listener = await grantOf({ listen: true, talk: false, video: false });
  assert.equal(listener.canPublish, false);
});

test('side voice tokens use a per-game room and carry the microphone only', async () => {
  const jwt = await mediaToken(cfg, {
    code: 'ABC123', channel: 'team-0', generation: 'game-7', userId: 'u1', name: 'Sam',
    listen: true, talk: true, video: false,
  });
  const grant = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).video;
  assert.equal(grant.room, 'ABC123:team-0:game-7');
  assert.notEqual(mediaRoomName('ABC123', 'team-0', 'game-7'), mediaRoomName('ABC123', 'team-0', 'game-8'), 'the next side gets another room');
  assert.equal(mediaRoomName('ABC123', 'team-0'), 'ABC123:team-0', 'no generation for an old-style token');
  assert.equal(grant.canSubscribe, true);
  assert.deepEqual(grant.canPublishSources, ['microphone'], 'no camera in a team voice room');
});

test('the table camera’s token: sends only its camera to the table; hears and sees nothing', async () => {
  const jwt = await cameraToken(cfg, { code: 'CAM123', cameraId: 'abc' });
  const body = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.equal(body.sub, 'camera:abc');
  assert.equal(body.name, 'Table camera');
  assert.equal(body.video.room, 'CAM123:table', 'never the gallery');
  assert.equal(body.video.canSubscribe, false);
  assert.equal(body.video.canPublish, true);
  assert.deepEqual(body.video.canPublishSources, ['camera'], 'no microphone, no screen share');
  assert.equal(body.video.canPublishData, false);
  assert.ok(body.exp - Math.floor(Date.now() / 1000) <= 600, 'short-lived');
  assert.deepEqual(cameraPermission(), { canSubscribe: false, canPublish: true, canPublishSources: [TrackSource.CAMERA], canPublishData: false });
  assert.ok(!/^[0-9a-f-]+$/.test(CAMERA_PREFIX + 'abc'), 'can’t be mistaken for a user id');
});

test('table camera links: tied to the room and device, and not a session', () => {
  const auth = new Auth({} as never, 's'.repeat(40));
  const key = auth.signCameraKey('CAM123', 'dev1');
  assert.deepEqual(auth.verifyCameraKey(key), { code: 'CAM123', cameraId: 'dev1' });
  assert.equal(auth.verify(key), null, 'a camera link can’t be used to sign in');
  assert.equal(auth.verifyCameraKey(auth.sign({ id: 'u1', name: 'Sam', guest: false, admin: false })), null, 'a session isn’t a camera link');
  assert.equal(auth.verifyCameraKey(new Auth({} as never, 't'.repeat(40)).signCameraKey('CAM123', 'dev1')), null, 'signed by this server only');
  assert.equal(auth.verifyCameraKey(key.slice(0, -2) + 'xx'), null);
  assert.equal(auth.verifyCameraKey(42), null);
  const p = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
  assert.ok(p.exp - p.iat <= 12 * 3600, 'works for a games night at most');
});

test('a game runner’s token: sends only its screen and the game’s sound to the table; hears and sees nothing', async () => {
  const jwt = await gameToken(cfg, { code: 'GAM123', runner: '97' });
  const body = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.equal(body.sub, 'openbor:97');
  assert.equal(body.name, 'The game');
  assert.equal(body.video.room, 'GAM123:table', 'never the gallery');
  assert.equal(body.video.canSubscribe, false);
  assert.equal(body.video.canPublish, true);
  assert.deepEqual(body.video.canPublishSources, ['screen_share', 'screen_share_audio'], 'no microphone, no camera');
  assert.equal(body.video.canPublishData, false, 'it only reads the players’ buttons');
  assert.equal(body.video.canUpdateOwnMetadata, false);
  assert.deepEqual(gamePermission(), {
    canSubscribe: false, canPublish: true, canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO], canPublishData: false,
  });
});

test('a game runner’s name is checked before a token is made', async () => {
  await assert.rejects(gameToken(cfg, { code: 'GAM123', runner: '' }));
  await assert.rejects(gameToken(cfg, { code: 'GAM123', runner: '97:gallery' }));
  await assert.rejects(gameToken(cfg, { code: 'GAM123', runner: 'x'.repeat(33) }));
});

test('room sync keeps the room’s own runner at the table and removes any other', async () => {
  const calls: string[] = [];
  const present: Record<string, string[]> = { 'GAM123:table': ['openbor:97', 'openbor:96', 'u1'], 'GAM123:gallery': ['openbor:98', 'openbor:97'] };
  const fake = {
    listParticipants: async (room: string) => (present[room] ?? []).map((identity) => ({ identity })),
    removeParticipant: async (room: string, id: string) => { calls.push(`remove ${id} from ${room}`); },
    updateParticipant: async (room: string, id: string) => { calls.push(`update ${id} in ${room}`); },
    deleteRoom: async () => undefined,
  };
  const runners = new GameRunners();
  runners.set('GAM123', '97');
  runners.set('OTHER1', '96');
  const sync = new MediaSync(cfg, runners);
  (sync as unknown as { client: typeof fake }).client = fake;
  const room = {
    rec: { code: 'GAM123', hostId: 'host-a', seats: {}, game: { status: 'playing' }, settings: {}, tableCamera: null },
    voiceGeneration: () => null,
    teamVoiceChannels: () => [],
    voiceRight: () => ({ listen: true, talk: true, video: false }),
    isTableCamera: () => false,
  };
  const apply = () => (sync as unknown as { apply(code: string, r: typeof room): Promise<void> }).apply('GAM123', room);
  await apply();
  assert.deepEqual(calls.sort(), [
    'remove openbor:96 from GAM123:table', // another room's runner
    'remove openbor:97 from GAM123:gallery',
    'remove openbor:98 from GAM123:gallery',
    'update u1 in GAM123:table',
  ]);

  // Once the runner is gone from the list (it stopped), sync removes it too.
  calls.length = 0;
  runners.clear('GAM123');
  await apply();
  assert.ok(calls.includes('remove openbor:97 from GAM123:table'));
});

test('a room’s runner change makes room sync run again', () => {
  const runners = new GameRunners();
  const sync = new MediaSync(cfg, runners);
  const applied: string[] = [];
  (sync as unknown as { apply(code: string): Promise<void> }).apply = async (code: string) => { applied.push(code); };
  const room = {
    rec: { code: 'GAM123', hostId: 'host-a', seats: {}, game: { status: 'playing' }, settings: {}, tableCamera: null },
    voiceGeneration: () => null, teamVoiceChannels: () => [], voiceRight: () => null, isTableCamera: () => false,
  };
  const last = (sync as unknown as { last: Map<string, string> }).last;
  sync.changed(room);
  const first = last.get('GAM123');
  sync.changed(room);
  assert.equal(last.get('GAM123'), first, 'no change, same signature');
  runners.set('GAM123', '97');
  sync.changed(room);
  assert.notEqual(last.get('GAM123'), first, 'a new runner changes it');
  for (const t of (sync as unknown as { timers: Map<string, ReturnType<typeof setTimeout>> }).timers.values()) clearTimeout(t);
});

test('OPENBOR_KNOWN_RUNNERS lists one runner per room', () => {
  assert.equal(GameRunners.fromEnv({}).size, 0);
  const runners = GameRunners.fromEnv({ OPENBOR_KNOWN_RUNNERS: 'GAM123=97, TEST7=98' });
  assert.ok(runners.isRunner('GAM123', 'openbor:97'));
  assert.ok(runners.isRunner('TEST7', 'openbor:98'));
  assert.ok(!runners.isRunner('GAM123', 'openbor:98'));
  assert.ok(!runners.isRunner('GAM123', '97'));
  assert.ok(!runners.isRunner('NOPE', 'openbor:97'));
  assert.throws(() => GameRunners.fromEnv({ OPENBOR_KNOWN_RUNNERS: 'GAM123' }), /isn't CODE=runner/);
  assert.throws(() => GameRunners.fromEnv({ OPENBOR_KNOWN_RUNNERS: 'GAM123=97:gallery' }), /isn't CODE=runner/);
  assert.throws(() => GameRunners.fromEnv({ OPENBOR_KNOWN_RUNNERS: 'GAM123=97,GAM123=98' }), /given twice/);
});

test('the host may share the screen: the token names the screen share source, and only with a share right', async () => {
  assert.deepEqual(publishSources({ talk: true, video: false, share: true }), [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE]);
  assert.deepEqual(publishSources({ talk: false, video: false, share: true }), [TrackSource.SCREEN_SHARE], 'a host who does not talk still shares');
  assert.equal(mediaPermission({ listen: true, talk: false, video: false, share: true }).canPublish, true);
  const host = await mediaToken(cfg, { code: 'ABC123', channel: 'table', userId: 'u1', name: 'Sam', listen: true, talk: true, video: false, share: true });
  const grant = JSON.parse(Buffer.from(host.split('.')[1], 'base64url').toString()).video;
  assert.deepEqual(grant.canPublishSources, ['microphone', 'screen_share']);
  const watcher = await grantOf({ listen: true, talk: true, video: false, share: false });
  assert.deepEqual(watcher.canPublishSources, ['microphone'], 'a watcher cannot share');
});

test('a host change changes the room sync signature, so the old host loses the share right', () => {
  const sync = new MediaSync(cfg, new GameRunners());
  const applied: string[] = [];
  (sync as unknown as { apply(code: string): Promise<void> }).apply = async (code: string) => { applied.push(code); };
  const room = {
    rec: { code: 'GAM123', hostId: 'host-a', seats: {}, game: { status: 'playing' }, settings: {}, tableCamera: null },
    voiceGeneration: () => null, teamVoiceChannels: () => [], voiceRight: () => null, isTableCamera: () => false,
  };
  const last = (sync as unknown as { last: Map<string, string> }).last;
  sync.changed(room);
  const before = last.get('GAM123');
  room.rec.hostId = 'host-b';
  sync.changed(room);
  assert.notEqual(last.get('GAM123'), before, 'a new host makes room sync run again');
  for (const t of (sync as unknown as { timers: Map<string, ReturnType<typeof setTimeout>> }).timers.values()) clearTimeout(t);
});
