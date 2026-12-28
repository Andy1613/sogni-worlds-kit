import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildWorld } from '../cli/commands/build.js';
import { buildIsStale } from '../cli/lib/build-freshness.js';
import { writeJson, sha256, sha256File } from '../cli/lib/files.js';
import { figureFiles, figureInputs } from '../cli/lib/figures.js';
import { filmsOf } from '../cli/lib/plan.js';
import { recordVerdict } from '../cli/lib/takes.js';
import { ffmpeg, probe } from '../cli/lib/media.js';
import { tempDir, pathsAt, syntheticVideo } from './helpers.js';
import { currentSelectionInputs } from '../cli/lib/selection-state.js';

const quiet = { step() {}, ok() {}, warn() {}, info() {}, fail() {}, title() {}, next() {}, dim() {} };

test('build omits a stale outline while reusing already-finished films', async () => {
  const paths = pathsAt(tempDir('build-selection'), 'selection-build');
  mkdirSync(paths.stills, { recursive: true });
  await sharp({ create: { width: 192, height: 128, channels: 3, background: '#335577' } }).png().toFile(join(paths.stills, 'a.png'));

  const originalSelect = { positive: [[0.25, 0.5]] };
  const currentSelect = { positive: [[0.5, 0.5]] };
  const plan = {
    id: 'selection-build', title: 'Selection build', order: 'free', voices: { guide: { studio: 'serena', label: 'Guide' }, caller: { studio: 'serena', label: 'Caller' } }, music: null,
    places: [{ id: 'a', title: 'A', still: 'stills/a.png', narration: { voice: 'guide', lines: ['The door is open.', { voice: 'caller', text: 'Not yet.' }] }, objects: [
      { id: 'door', label: 'Open the door', at: [0.5, 0.5], collect: true, figureLook: 'a brass door key', select: currentSelect, film: { frames: 24 } },
    ] }],
  };

  const takePath = join(paths.renders, 'a-door', 'take-1.mp4');
  await syntheticVideo(takePath, { source: 'testsrc2=size=SIZE:rate=24', seconds: 1 });
  const takeSha = sha256File(takePath);
  writeJson(join(paths.renders, 'a-door', 'take-1.json'), { film: 'a-door', take: 1, kind: 'moment', projectId: 'moment-1',
    width: 192, height: 128, frames: 24, status: 'completed', sha256: takeSha });
  recordVerdict(paths, takeSha, { film: 'a-door', take: 1, verdict: 'approved', note: '', by: 'you' });

  const stillSha = sha256File(join(paths.stills, 'a.png'));
  writeJson(join(paths.selections, 'a-door.json'), { status: 'completed', ...currentSelectionInputs(originalSelect, stillSha),
    outline: { width: 1536, height: 1024, path: 'M10 10L100 10L100 100Z' } });
  writeFileSync(join(paths.selections, 'a-door.png'), 'selection mask');

  const figure = figureFiles(paths, 'a-door');
  mkdirSync(figure.dir, { recursive: true });
  writeFileSync(figure.glb, 'generated glb');
  writeFileSync(figure.cutout, 'generated cutout');
  const figureInput = figureInputs(paths, plan, plan.places[0], plan.places[0].objects[0], 'a-door');
  writeJson(figure.receipt, { ...figureInput, status: 'completed', glbSha256: sha256('generated glb'), cutoutSha256: sha256('generated cutout') });
  plan.places[0].objects[0].figureLook = 'an ornate brass door key';

  // Model valid, already-finished media and a matching manifest. This exercises the world-assembly/reuse path
  // and isolates stale-outline filtering from the separate fresh-media encoding tests.
  const main = join(paths.build, 'films', 'a-door.mp4');
  const half = join(paths.build, 'films', 'a-door-720.mp4');
  mkdirSync(join(paths.build, 'films'), { recursive: true });
  await ffmpeg(['-i', takePath, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', main]);
  await ffmpeg(['-i', takePath, '-map', '0:v:0', '-map', '0:a?', '-vf', 'scale=96:64:flags=lanczos', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-crf', '23', '-maxrate', '4500000', '-bufsize', '9000000', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', half]);
  const info = await probe(main);
  assert.equal(filmsOf(plan)[0].id, 'a-door');
  const source = takeSha;
  writeJson(join(paths.build, '.manifest.json'), { 'films/a-door.mp4': { source, recipe: 'film-v2', info, lufs: -22 } });

  mkdirSync(join(paths.audio, 'narration'), { recursive: true });
  writeFileSync(join(paths.audio, 'narration', 'a.mp3'), 'previous narration');
  writeJson(join(paths.audio, 'narration', 'a.json'), { status: 'completed', mp3: 'a.mp3', lines: [{ text: 'An older line.', speaker: 'Guide' }], voices: ['guide'],
    inputsHash: '0'.repeat(64) });

  const result = await buildWorld({ paths, plan, say: quiet });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.delivery, []);
  assert.deepEqual(result.staleOutlines, [{ key: 'a-door', reasons: ['selection prompt changed'] }]);
  assert.deepEqual(result.missing.find(item => item.kind === 'narration'), { film: 'narration of a', kind: 'narration', state: 'stale', reasons: ['audio inputs changed'] });
  assert.deepEqual(result.world.places[0].narration.lines, [{ text: 'The door is open.', speaker: 'Guide' }, { text: 'Not yet.', speaker: 'Caller' }], 'stale dialogue falls back to current text and speaker labels');
  assert.equal(result.world.places[0].hotspots[0].outline, null);
  assert.equal(JSON.parse(readFileSync(join(paths.build, 'world.json'), 'utf8')).places[0].hotspots[0].outline, null);
  assert.equal(result.world.places[0].hotspots[0].figure, undefined, 'a stale generated figure is left out');
  assert.deepEqual(result.missing.find(item => item.kind === 'figure'), {
    film: 'figure a-door', kind: 'figure', state: 'stale', reasons: ['prompt changed'], imported: false,
  });
  assert.equal(buildIsStale(paths, plan), false, 'the completed world records the exact inputs it assembled');
  const still = join(paths.stills, 'a.png'), originalStill = readFileSync(still);
  writeFileSync(still, 'changed still bytes');
  assert.equal(buildIsStale(paths, plan), true, 'a media change is visible even when the plan file did not change');
  writeFileSync(still, originalStill);
  writeFileSync(join(paths.build, 'films', 'a-door.mp4'), 'changed build output');
  assert.equal(buildIsStale(paths, plan), true, 'changed encoded output is not treated as a fresh build');
});

test('removed route outputs do not make a rebuilt world stale when deleted', async () => {
  const paths = pathsAt(tempDir('build-removed-route'), 'removed-route-build');
  mkdirSync(paths.stills, { recursive: true });
  for (const [id, background] of [['a', '#335577'], ['b', '#775533']]) {
    await sharp({ create: { width: 192, height: 128, channels: 3, background } }).png().toFile(join(paths.stills, `${id}.png`));
  }
  const plan = {
    id: 'removed-route-build', title: 'Removed route build', order: 'linear', music: null,
    places: [
      { id: 'a', still: 'stills/a.png', objects: [{ id: 'bridge', goes: 'b', film: { frames: 24 } }] },
      { id: 'b', still: 'stills/b.png', loop: { frames: 24 }, objects: [] },
    ],
  };
  const addTake = async film => {
    const video = join(paths.renders, film, 'take-1.mp4');
    await syntheticVideo(video, { source: 'testsrc2=size=SIZE:rate=24', seconds: 1 });
    const takeSha = sha256File(video);
    writeJson(join(paths.renders, film, 'take-1.json'), { film, take: 1, kind: film === 'b-loop' ? 'loop' : 'crossing',
      projectId: `test-${film}`, width: 192, height: 128, frames: 24, status: 'completed', sha256: takeSha });
    recordVerdict(paths, takeSha, { film, take: 1, verdict: 'approved', note: '', by: 'test' });
  };
  await addTake('a-bridge');
  await addTake('b-loop');
  writeJson(paths.plan, plan);

  const first = await buildWorld({ paths, plan, say: quiet });
  assert.deepEqual(first.issues, []);
  assert.deepEqual(first.delivery, []);
  assert.equal(first.world.places[0].hotspots[0].to, 'b');
  assert.equal(buildIsStale(paths, plan), false);

  plan.places[0].objects = [];
  writeJson(paths.plan, plan);
  assert.equal(buildIsStale(paths, plan), true, 'the plan change makes the previous build stale');
  const rebuilt = await buildWorld({ paths, plan, say: quiet });
  assert.deepEqual(rebuilt.issues, []);
  assert.deepEqual(rebuilt.delivery, []);
  assert.equal(rebuilt.world.places[0].hotspots.length, 0, 'the removed route is absent from the rebuilt world');
  assert.equal(buildIsStale(paths, plan), false, 'the successful rebuild records the current plan');

  const manifest = JSON.parse(readFileSync(join(paths.build, '.manifest.json'), 'utf8'));
  assert.ok(manifest['films/a-bridge.mp4'], 'the old output entry remains as a reusable build record');
  unlinkSync(join(paths.build, manifest['films/a-bridge.mp4'].outputs[0]));
  assert.equal(buildIsStale(paths, plan), false, 'a deleted output no longer served by the world is ignored');

  unlinkSync(join(paths.build, manifest['films/b-loop.mp4'].outputs[0]));
  assert.equal(buildIsStale(paths, plan), true, 'a deleted output still served by the world remains stale');
});
