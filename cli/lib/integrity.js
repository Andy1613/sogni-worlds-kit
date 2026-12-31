import { realpathSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { sha256File } from './files.js';
import { isInsideWorld, resolveContainedFile } from './paths.js';

function inspectResolvedFile(file, { expectedSha256, checks = [] } = {}) {
  let stat;
  try { stat = statSync(file); } catch {
    return { state: 'missing', file: null, sha256: null, reasons: ['asset file is missing'] };
  }
  if (!stat.isFile()) return { state: 'unavailable', file: null, sha256: null, reasons: ['asset is not a local file'] };
  const sha256 = sha256File(file);
  const reasons = [];
  if (expectedSha256 && sha256 !== expectedSha256) reasons.push('asset bytes changed');
  for (const check of checks) {
    const result = check({ file, sha256 });
    if (result === true || result == null) continue;
    reasons.push(...(Array.isArray(result) ? result : [String(result)]));
  }
  return { state: reasons.length ? 'stale' : 'current', file, sha256, reasons };
}

/** Authoritative check for a world-local asset's active bytes and supplied checks. */
export function inspectAsset(worldDir, name, options) {
  if (typeof name !== 'string' || !isInsideWorld(worldDir, name))
    return { state: 'unavailable', file: null, sha256: null, reasons: ['asset path is outside the world'] };
  const file = resolve(worldDir, name);
  try {
    const root = realpathSync(worldDir);
    if (!isInsideWorld(root, relative(root, realpathSync(file))))
      return { state: 'unavailable', file: null, sha256: null, reasons: ['asset is not a local file'] };
  } catch {
    return { state: 'missing', file: null, sha256: null, reasons: ['asset file is missing'] };
  }
  return inspectResolvedFile(file, options);
}

/** Inspect an absolute path resolved from a world's paths object. */
export function inspectAssetFile(paths, file, options) {
  const name = relative(paths.dir, file);
  // Resolve through Kit's path policy so explicitly trusted storage links remain usable.
  const resolved = resolveContainedFile(paths.dir, name);
  return resolved.ok ? inspectResolvedFile(resolved.path, options) : inspectAsset(paths.dir, name, options);
}
