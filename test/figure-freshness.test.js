import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { figureFiles, figureFreshness, figureInputs } from '../cli/lib/figures.js';
import { sha256 } from '../cli/lib/files.js';
import { pathsAt, tempDir } from './helpers.js';

function fixture(t) {
  const paths = pathsAt(tempDir('figure-freshness'), 'figure-world');
  const place = { id: 'a', still: 'stills/a.png', objects: [] };
  const object = { id: 'key', label: 'Turn the key', collect: true, figureLook: 'a brass key' };
  const plan = { places: [place], edits: {} };
  const key = 'a-key', files = figureFiles(paths, key);
  mkdirSync(join(paths.dir, 'stills'), { recursive: true });
  mkdirSync(paths.selections, { recursive: true });
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(join(paths.dir, place.still), 'still');
  writeFileSync(join(paths.selections, `${key}.png`), 'mask');
  writeFileSync(files.glb, 'glb');
  writeFileSync(files.cutout, 'cutout');
  return { paths, place, object, plan, key, files };
}

test('a generated figure is current only while its source and selection inputs match', t => {
  const f = fixture(t);
  const inputs = figureInputs(f.paths, f.plan, f.place, f.object, f.key);
  const receipt = { ...inputs, status: 'completed', glbSha256: sha256('glb'), cutoutSha256: sha256('cutout') };
  assert.equal(figureFreshness(f.paths, f.files, receipt, inputs).state, 'current');

  writeFileSync(join(f.paths.dir, f.place.still), 'edited still');
  const changed = figureInputs(f.paths, f.plan, f.place, f.object, f.key);
  assert.deepEqual(figureFreshness(f.paths, f.files, receipt, changed), { state: 'stale', reasons: ['sourceSha256 changed'] });
});

test('imported GLBs are checked for intact files without comparing Kit generation inputs', t => {
  const f = fixture(t);
  const receipt = { status: 'completed', importedFrom: 'source/model.glb', glbSha256: sha256('glb'), cutoutSha256: sha256('cutout') };
  assert.deepEqual(figureFreshness(f.paths, f.files, receipt, null), { state: 'current', reasons: [], imported: true });
  writeFileSync(f.files.glb, 'changed');
  assert.deepEqual(figureFreshness(f.paths, f.files, receipt, null), { state: 'unavailable', reasons: ['GLB file changed'], imported: true });
});
