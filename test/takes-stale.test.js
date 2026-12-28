import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { filmsOf } from '../cli/lib/plan.js';
import { filmPrompt } from '../cli/lib/seedance.js';
import { readJson, sha256, writeJson } from '../cli/lib/files.js';
import { MODEL } from '../cli/lib/h3.js';
import { listTakes } from '../cli/lib/takes.js';
import { pathsAt, tempDir } from './helpers.js';

test('a take becomes stale when its direction, duration, push-in or keyframe input changes', () => {
  const paths = pathsAt(tempDir('take-stale'), 'stale');
  mkdirSync(paths.stills, { recursive: true });
  mkdirSync(paths.renders, { recursive: true });
  writeFileSync(join(paths.stills, 'a.jpg'), 'still bytes');
  writeFileSync(join(paths.stills, 'key.jpg'), 'keyframe bytes');
  const plan = { places: [{ id: 'a', still: 'stills/a.jpg', objects: [{ id: 'door', goes: 'a', film: {
    frames: 48, action: 'open the door', sound: 'quiet wind', keyframes: [{ image: 'stills/key.jpg', frame: 24 }],
    pushIn: { at: [0.5, 0.5], zoom: 1.2 },
  } }] }] };
  const [film] = filmsOf(plan);
  const stillSha = sha256('still bytes');
  const keySha = sha256('keyframe bytes');
  const dir = join(paths.renders, film.id);
  mkdirSync(dir, { recursive: true });
  const receiptPath = join(dir, 'take-1.json');
  writeJson(receiptPath, {
    film: film.id, take: 1, status: 'completed', kind: film.kind, from: film.from, to: film.to, object: film.object,
    model: MODEL, frames: film.frames, prompt: filmPrompt(film), pushIn: film.pushIn,
    references: [
      { role: 'first', path: film.first, sha256: stillSha }, { role: 'last', path: film.last, sha256: stillSha },
      { role: 'keyframe', path: 'stills/key.jpg', frame: 24, sha256: keySha },
    ],
  });
  const current = () => listTakes(paths, film.id, undefined, undefined, filmsOf(plan)[0])[0];
  assert.equal(current().stale, false);

  const receipt = readJson(receiptPath);
  writeJson(receiptPath, { ...receipt, model: 'previous-default-model' });
  assert.ok(current().staleReasons.includes('model changed'));
  writeJson(receiptPath, receipt);

  plan.places[0].objects[0].film.action = 'open the door slowly';
  assert.ok(current().staleReasons.includes('render prompt changed'));
  plan.places[0].objects[0].film.action = 'open the door';
  plan.places[0].objects[0].film.frames = 72;
  assert.ok(current().staleReasons.includes('duration changed'));
  plan.places[0].objects[0].film.frames = 48;
  plan.places[0].objects[0].film.pushIn.zoom = 1.3;
  assert.ok(current().staleReasons.includes('push-in changed'));
  plan.places[0].objects[0].film.pushIn.zoom = 1.2;
  writeFileSync(join(paths.stills, 'key.jpg'), 'edited keyframe bytes');
  assert.ok(current().staleReasons.includes('keyframes changed'));
});
