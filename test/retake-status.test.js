import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { WORLDS, worldPaths } from '../cli/lib/paths.js';
import { sha256, writeJson } from '../cli/lib/files.js';
import { gather, nextAction } from '../cli/commands/status.js';

test('historical takes remain visible without requesting another current take', t => {
  mkdirSync(WORLDS, { recursive: true });
  const dir = mkdtempSync(join(WORLDS, 'test-retake-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = basename(dir);
  const paths = worldPaths(id);
  const film = 'pier-loop';
  const renders = join(paths.renders, film);
  for (const folder of [paths.stills, paths.review, renders]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(paths.stills, 'pier.jpg'), 'picture');
  writeFileSync(paths.plan, JSON.stringify({ id: 'trip', title: 'Trip', order: 'free', places: [
    { id: 'pier', title: 'Pier', still: 'stills/pier.jpg', objects: [], loop: { frames: 243,
      action: 'A wide shot holds the position and framing established by Picture 1: the clouds drift gently across the harbour while small ripples move between the boats.',
      sound: 'Wind blows.' } },
  ] }));
  function record(take, frames, status) {
    const bytes = 'video ' + take;
    if (status === 'completed') writeFileSync(join(renders, 'take-' + take + '.mp4'), bytes);
    writeJson(join(renders, 'take-' + take + '.json'), { film, take, frames, status, sha256: sha256(bytes) });
  }
  // Exercise the post-canary decision independently of which film a plan uses as its canary.
  function check(state) {
    const s = gather(id);
    assert.deepEqual(s.errors, []);
    assert.deepEqual(s.byState[state], [film]);
    assert.deepEqual(s.staleTakes.map(take => take.take), [1]);
    return nextAction({ ...s, canary: null });
  }
  record(1, 121, 'completed');
  assert.match(check('unrendered').command, /--only pier-loop/);
  record(2, 243, 'completed');
  writeJson(join(paths.review, 'verdicts.json'), { [sha256('video 2')]: { verdict: 'approved' } });
  assert.doesNotMatch(check('approved').command, /--only pier-loop/);
  writeJson(join(paths.review, 'verdicts.json'), {});
  assert.doesNotMatch(check('unjudged').command, /--only pier-loop/);
  record(2, 243, 'submitted');
  assert.doesNotMatch(check('rendering').command, /--only pier-loop/);
});

test('mixed history recommends only the missing film and explains only its causes', () => {
  const action = nextAction({
    id: 'trip', exists: true, places: 2, planWritten: true, stillsMissing: [], errors: [],
    selections: { needed: [], failed: [] }, takes: 3,
    byState: { approved: ['a-loop'], unrendered: ['b-loop'] },
    staleTakes: [
      { film: 'a-loop', reasons: ['duration changed'] },
      { film: 'b-loop', reasons: ['model changed'] },
    ],
  });
  assert.match(action.command, /--only b-loop/);
  assert.match(action.why, /model changed/);
  assert.doesNotMatch(action.command + action.why, /a-loop|duration changed/);
});
