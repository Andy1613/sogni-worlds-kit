import { sha256 } from './files.js';

/** The SAM 3 prompt for an object's `select`: clicks (one object) or text (every match, e.g. a flock). */
export function samPrompt(select) {
  const points = [
    ...(select.positive ?? []).map(([x, y]) => ({ x, y, label: 'positive' })),
    ...(select.negative ?? []).map(([x, y]) => ({ x, y, label: 'negative' })),
  ];
  const boxes = select.box ? [{ x0: select.box[0], y0: select.box[1], x1: select.box[2], y1: select.box[3] }] : undefined;
  if (select.text) return { text: select.text, ...(boxes ? { boxes } : {}), threshold: select.threshold ?? 0.5, maxInstances: select.instances ?? 16 };
  return { points, ...(boxes ? { boxes } : {}), threshold: select.threshold ?? 0.5, multimask: true, maxInstances: 1 };
}

/** What an outline was made from: the clicks, cleanup settings and the still. */
export function selectionInputsHash(select, stillSha256) {
  return sha256(JSON.stringify({ prompt: samPrompt(select), cleanup: select.cleanup ?? null, still: stillSha256 }));
}

/** The current inputs persisted alongside a selection receipt. */
export function currentSelectionInputs(select, stillSha256) {
  return {
    inputsHash: stillSha256 ? selectionInputsHash(select, stillSha256) : null,
    prompt: samPrompt(select),
    stillSha256,
  };
}

/** Explain changed inputs while retaining compatibility with receipts made before inputsHash. */
export function selectionChangeReasons(previous, current) {
  if (!previous) return [];
  const reasons = [];
  const promptChanged = JSON.stringify(previous.prompt) !== JSON.stringify(current.prompt);
  const stillChanged = previous.stillSha256 !== current.stillSha256;
  if (promptChanged) reasons.push('selection prompt changed');
  if (stillChanged) reasons.push('still changed');

  if (previous.inputsHash) {
    if (previous.inputsHash === current.inputsHash) return [];
    if (!reasons.length) reasons.push('selection settings changed');
    return reasons;
  }
  return reasons;
}

/** Only completed outlines are stale results; pending and failed receipts keep their own states. */
export function staleSelection(previous, current) {
  if (previous?.status !== 'completed') return null;
  const reasons = selectionChangeReasons(previous, current);
  return reasons.length ? { stale: true, reasons } : null;
}

/** Use a completed outline in a build only while its recorded inputs still match. */
export function selectionForBuild(previous, select, stillSha256) {
  const stale = staleSelection(previous, currentSelectionInputs(select, stillSha256));
  return { selection: stale ? null : previous, stale };
}

/**
 * Should this object be selected (again)? `previous` is its selections/<key>.json.
 * Returns 'resume' | 'select' | 'skip' | 'unknown' (a submit whose outcome is unknown).
 */
export function selectionAction(previous, current, { named = false, redo = false } = {}) {
  if (previous?.status === 'submitted' && previous.projectId) return 'resume';
  if (previous?.status === 'submitting' && !previous.projectId && !redo && !named) return 'unknown';
  if (!previous || redo || named) return 'select';
  if (selectionChangeReasons(previous, current).length) return 'select';
  return previous.status === 'completed' || previous.status === 'failed' ? 'skip' : 'select';
}
