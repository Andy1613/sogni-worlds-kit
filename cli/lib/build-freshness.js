import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { readJson, sha256, sha256File } from './files.js';
import { filmsOf } from './plan.js';
import { isInsideWorld } from './paths.js';
import { inspectAssetFile } from './integrity.js';
import { mediaRefs } from './worldjson.js';
import { approvedTake, listTakes, readNotes, readVerdicts } from './takes.js';
import { isDraft } from './seedance.js';

function filesUnder(dir, output = []) {
  if (!existsSync(dir)) return output;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(path, output);
    // SAM's source masks can be large; build consumes only their traced outline JSON.
    else if (entry.isFile() && !entry.name.endsWith('.mask.mp4')) output.push(path);
  }
  return output;
}

/** Hash the plan and all current project files that can affect world assembly. */
export function buildInputsHash(paths, plan) {
  const files = new Set([paths.plan, join(paths.review, 'verdicts.json')]);
  for (const dir of [paths.stills, paths.selections, paths.audio, join(paths.dir, 'figures')]) {
    for (const file of filesUnder(dir)) files.add(file);
  }

  // Original photos, voice references, keyframes and owned music can be
  // outside the generated folders above, but still affect a fresh build.
  const addPlanPaths = (value, key = '') => {
    if (Array.isArray(value)) { for (const item of value) addPlanPaths(item, key); return; }
    if (!value || typeof value !== 'object') {
      if (typeof value === 'string' && ['photo', 'still', 'file', 'image'].includes(key) && isInsideWorld(paths.dir, value)) {
        files.add(resolve(paths.dir, value));
      }
      return;
    }
    for (const [name, child] of Object.entries(value)) addPlanPaths(child, name);
  };
  addPlanPaths(plan);

  const verdicts = readVerdicts(paths), notes = readNotes(paths);
  const selectedTakes = [];
  for (const film of filmsOf(plan)) {
    const take = approvedTake(listTakes(paths, film.id, verdicts, notes, film));
    if (!take || isDraft(take.journal)) continue;
    files.add(take.files.journal);
    const video = existsSync(take.files.video) ? statSync(take.files.video) : null;
    selectedTakes.push({ film: film.id, take: take.take, sha256: take.sha,
      video: video ? { size: video.size, mtimeMs: video.mtimeMs } : null });
  }

  const entries = [...files].sort().map(file => ({
    path: relative(paths.dir, file).split('\\').join('/'),
    sha256: inspectAssetFile(paths, file).sha256,
  }));
  return sha256(JSON.stringify({ version: 1, planSha256: inspectAssetFile(paths, paths.plan).sha256, selectedTakes, entries }));
}

export const buildOutputsHash = (paths, files) => sha256(JSON.stringify(files.map(file => inspectAssetFile(paths, file).sha256)));

/** Old builds without an input fingerprint need one rebuild to establish it. */
export function buildIsStale(paths, plan) {
  const world = join(paths.build, 'world.json');
  if (!existsSync(world)) return false;
  const manifest = readJson(join(paths.build, '.manifest.json'), {});
  if (manifest.worldInputsHash !== buildInputsHash(paths, plan)) return true;
  if (manifest.worldSha256 && inspectAssetFile(paths, world, { expectedSha256: manifest.worldSha256 }).state !== 'current') return true;
  const served = new Set(mediaRefs(readJson(world, {})));
  for (const entry of Object.values(manifest)) {
    if (!Array.isArray(entry?.outputs) || !Array.isArray(entry.outputsStat)) continue;
    const current = entry.outputs
      .map((file, index) => ({ file: join(paths.build, file), ref: file, stat: entry.outputsStat[index] }))
      .filter(output => served.has(output.ref));
    if (current.some(({ file, stat }) => !existsSync(file) || statSync(file).size !== stat?.size ||
        statSync(file).mtimeMs !== stat?.mtimeMs)) return true;
  }
  return false;
}
