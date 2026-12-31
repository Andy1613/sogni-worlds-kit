import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256 } from '../cli/lib/files.js';
import { inspectAsset, inspectAssetFile } from '../cli/lib/integrity.js';

test('integrity is the single source for present, missing, changed and unsupported assets', t => {
  const root = mkdtempSync(join(tmpdir(), 'world-integrity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'stills'));
  writeFileSync(join(root, 'stills/a.jpg'), 'image bytes');
  const hash = sha256('image bytes');
  assert.equal(inspectAsset(root, 'stills/a.jpg', { expectedSha256: hash }).state, 'current');
  assert.equal(inspectAsset(root, 'stills/a.jpg', { expectedSha256: '0'.repeat(64) }).state, 'stale');
  assert.equal(inspectAsset(root, 'stills/missing.jpg').state, 'missing');
  assert.equal(inspectAsset(root, '../outside.jpg').state, 'unavailable');
  assert.deepEqual(inspectAsset(root, 'stills/a.jpg', { checks: [() => 'receipt mismatch'] }).reasons, ['receipt mismatch']);
  assert.equal(inspectAssetFile({ dir: root }, join(root, 'stills/a.jpg'), { expectedSha256: hash }).state, 'current');
  assert.equal(inspectAssetFile({ dir: root }, join(root, '../outside.jpg')).state, 'unavailable');
});
