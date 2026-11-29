import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The client stages import CSS, so they can't be rendered by the Node test
// runner. This guards the shape that QA found missing in #125: the Pong stage
// must hand its controls to the shared GameActions bar, which is what gives
// the host a Start button and disables it until two seats are taken.
const source = readFileSync(fileURLToPath(new URL('./pong.tsx', import.meta.url)), 'utf8');
const stage = source.slice(source.indexOf('function PongStage'), source.indexOf('function PongConfigPicker'));

test('Pong Stage uses the shared GameActions bar', () => {
  assert.match(source, /import\s+\{\s*GameActions\s*\}\s+from '\.\.\/kit\/kit'/, 'GameActions is imported');
  assert.match(stage, /return \(\s*<GameActions\b/, 'the returned stage is wrapped');
  assert.match(stage, /<GameActions[^>]*minPlayers=\{2\}/, 'two players are needed to start');
  // Pong's engine only understands `move` actions, so offering Resign would
  // send an action the engine rejects.
  assert.match(stage, /<GameActions[^>]*resign=\{false\}/, 'Resign is not offered');
  assert.ok(
    stage.indexOf('</GameActions>') > stage.indexOf('<div className="pong-stage">'),
    'the whole stage, not just part of it, sits inside the action bar',
  );
});
