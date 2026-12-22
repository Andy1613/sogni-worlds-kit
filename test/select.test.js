import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentSelectionInputs, samPrompt, selectionAction, selectionInputsHash, selectionForBuild, staleSelection } from '../cli/lib/selection-state.js';

const select = { positive: [[0.5, 0.5]], negative: [[0.2, 0.8]] };
const current = (clicks = select, still = 'still-1') => ({ inputsHash: selectionInputsHash(clicks, still), prompt: samPrompt(clicks), stillSha256: still });

test('an outline is made again when its clicks or its still change, without --redo', () => {
  const made = { status: 'completed', inputsHash: selectionInputsHash(select, 'still-1') };
  assert.equal(selectionAction(made, current()), 'skip');
  assert.equal(selectionAction(made, current({ ...select, negative: [[0.3, 0.7]] })), 'select');
  assert.equal(selectionAction(made, current(select, 'still-2')), 'select');
});

test('completed outlines report changed inputs and are omitted from builds', () => {
  const made = { status: 'completed', inputsHash: selectionInputsHash(select, 'still-1'), prompt: samPrompt(select), stillSha256: 'still-1', outline: { path: 'old' } };
  assert.equal(staleSelection(made, current()), null);
  assert.deepEqual(staleSelection(made, current({ ...select, negative: [[0.3, 0.7]] })), { stale: true, reasons: ['selection prompt changed'] });
  assert.deepEqual(staleSelection(made, current(select, 'still-2')), { stale: true, reasons: ['still changed'] });
  assert.deepEqual(selectionForBuild(made, select, 'still-2'), { selection: null, stale: { stale: true, reasons: ['still changed'] } });
  assert.deepEqual(selectionForBuild(made, select, 'still-1'), { selection: made, stale: null });
  assert.equal(staleSelection({ ...made, status: 'submitted' }, current(select, 'still-2')), null, 'unfinished receipts keep their resume state');
});

test('a cleanup-only change is stale even when the prompt and still are unchanged', () => {
  const made = { status: 'completed', inputsHash: selectionInputsHash(select, 'still-1'), prompt: samPrompt(select), stillSha256: 'still-1' };
  const changed = { ...select, cleanup: { near: false } };
  assert.deepEqual(staleSelection(made, currentSelectionInputs(changed, 'still-1')), { stale: true, reasons: ['selection settings changed'] });
});

test('outlines made before hashes were recorded compare their prompt and still', () => {
  const legacy = { status: 'completed', prompt: samPrompt(select), stillSha256: 'still-1' };
  assert.equal(selectionAction(legacy, current()), 'skip');
  assert.equal(selectionAction(legacy, current({ positive: [[0.6, 0.5]] })), 'select');
  assert.deepEqual(staleSelection(legacy, current({ positive: [[0.6, 0.5]] })), { stale: true, reasons: ['selection prompt changed'] });
});

test('naming an object with --only selects it again even when nothing changed', () => {
  const made = { status: 'completed', inputsHash: selectionInputsHash(select, 'still-1') };
  assert.equal(selectionAction(made, current(), { named: true }), 'select');
  assert.equal(selectionAction(made, current(), { redo: true }), 'select');
});

test('a submitted job is collected; a submit with an unknown outcome is never repeated silently', () => {
  assert.equal(selectionAction({ status: 'submitted', projectId: 'p' }, current()), 'resume');
  assert.equal(selectionAction({ status: 'submitting' }, current()), 'unknown');
  assert.equal(selectionAction({ status: 'submitting' }, current(), { named: true }), 'select');
});

test('a failed outline waits for new clicks rather than failing again the same way', () => {
  const failed = { status: 'failed', inputsHash: selectionInputsHash(select, 'still-1') };
  assert.equal(selectionAction(failed, current()), 'skip');
  assert.equal(selectionAction(failed, current({ positive: [[0.4, 0.4]] })), 'select');
});
