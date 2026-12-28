import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAction } from '../cli/commands/status.js';

const done = {
  id: 'trip', exists: true, photos: 3, photosNotIngested: 0, places: 3, stillsMissing: [], planWritten: true, errors: [], warnings: [],
  selections: { needed: [], done: 3, failed: [], stale: [] }, films: 5, takes: 5,
  byState: { unrendered: [], rendering: [], failed: [], unjudged: [], rejected: [], approved: ['a', 'b', 'c', 'd', 'e'] },
  unscreened: [], unlooked: [], unjudged: [], narrationNeeded: [], musicNeeded: false, built: true, buildStale: false,
  canary: { ids: ['a', 'b'], films: [], state: 'approved', waiting: [] },
};
const next = changes => nextAction({ ...done, ...changes }).command;

test('the next action follows the order a world is built', () => {
  assert.match(next({ exists: false }), /^node world new trip/);
  assert.match(next({ places: 0, photos: 0 }), /photos/);
  assert.match(next({ photosNotIngested: 2 }), /^node world ingest/);
  assert.match(next({ planWritten: false }), /write the plan/);
  assert.match(next({ errors: [{}] }), /^node world lint/);
  assert.match(next({ selections: { needed: ['a-door'], done: 0, failed: [] } }), /^node world select/);
  assert.match(next({ takes: 0 }), /--canary/);
  assert.match(next({ byState: { ...done.byState, rendering: ['a'] } }), /^node world render/);
  assert.match(next({ unscreened: ['a take 1'] }), /^node world screen/);
  assert.match(next({ unlooked: [{ film: 'a', take: 1 }], unjudged: ['a take 1'] }), /node world reject trip a 1/);
  assert.match(next({ unjudged: ['a take 1'] }), /^node world review/);
  assert.match(next({ byState: { ...done.byState, rejected: ['b'] } }), /--only b/);
  assert.match(next({ byState: { ...done.byState, unrendered: ['c'] } }), /node world render trip$/);
  assert.match(next({ narrationNeeded: ['a'] }), /^node world narrate/);
  assert.match(next({ musicNeeded: true }), /^node world music/);
  assert.match(next({ built: false }), /^node world build/);
  assert.match(next({ buildStale: true }), /^node world build/);
  assert.match(next({}), /^node world play/);
});

test('earlier steps win over later ones', () => {
  assert.match(next({ errors: [{}], takes: 0, built: false }), /^node world lint/);
  assert.match(next({ unscreened: ['x'], unjudged: ['x'], byState: { ...done.byState, rejected: ['b'] } }), /^node world screen/);
});

test('a stale film take is named with its reason and offered as a targeted retake', () => {
  const action = nextAction({ ...done, byState: { ...done.byState, unrendered: ['a-loop'] }, staleTakes: [
    { film: 'a-loop', take: 2, reasons: ['render prompt changed', 'duration changed'] },
  ] });
  assert.match(action.why, /a-loop.*render prompt changed.*duration changed/);
  assert.equal(action.command, 'node world render trip --only a-loop   — retake the stale film');
});

test('stale audio is named and offered as a targeted regeneration', () => {
  const speech = nextAction({ ...done, staleNarration: [{ key: 'harbour', reasons: ['audio inputs changed'] }] });
  assert.match(speech.why, /harbour narration.*audio inputs changed/);
  assert.equal(speech.command, 'node world narrate trip --only harbour');
  const dialogue = nextAction({ ...done, staleNarration: [{ key: 'inn', reasons: ['dialogue speaker turns changed'] }] });
  assert.equal(dialogue.command, 'node world narrate trip --only inn');
  const music = nextAction({ ...done, staleMusic: [{ key: 'music', reasons: ['audio inputs changed'] }] });
  assert.match(music.why, /music.*audio inputs changed/);
  assert.equal(music.command, 'node world music trip --retake');
});

test('stale or unavailable video tracking is named and offered as a targeted recovery', () => {
  const stale = nextAction({ ...done, staleTracking: [
    { key: 'harbour-boat', state: 'stale', reasons: ['approved loop changed'] },
  ], unavailableTracking: [] });
  assert.match(stale.why, /harbour-boat video tracking stale.*approved loop changed/);
  assert.equal(stale.command, 'node world track trip --only harbour-boat');
  const unavailable = nextAction({ ...done, staleTracking: [], unavailableTracking: [
    { key: 'harbour-boat', state: 'unavailable', reasons: ['tracked outline file is missing'] },
  ] });
  assert.match(unavailable.why, /tracked outline file is missing/);
  assert.equal(unavailable.command, 'node world track trip --only harbour-boat');
});

test('a stale generated figure is retaken, while an unavailable imported GLB is restored by its owner', () => {
  const generated = nextAction({ ...done, staleFigures: [{ key: 'harbour-key', reasons: ['maskSha256 changed'] }] });
  assert.equal(generated.command, 'node world figures trip --only harbour-key');
  const imported = nextAction({ ...done, unavailableFigures: [{ key: 'harbour-key', imported: true, reasons: ['GLB file is missing'] }] });
  assert.match(imported.why, /imported GLB files are unavailable/);
  assert.match(imported.command, /restore the imported GLB and cut-out/);
});

test('a stale outline is named with its reason and offered as a targeted selection', () => {
  const action = nextAction({ ...done, selections: { ...done.selections, stale: [
    { key: 'harbour-boat', reasons: ['still changed'] },
  ] } });
  assert.match(action.why, /harbour-boat.*still changed/);
  assert.equal(action.command, 'node world select trip --only harbour-boat');
});

test('before photos, the agent interviews the person and names the photos in story order', () => {
  const command = next({ places: 0, photos: 0 });
  assert.match(command, /interview the person/);
  assert.match(command, /01-harbour\.jpg/);
});

test('once the plan lints clean and nothing is spent, the person sees the plan first', () => {
  assert.match(next({ takes: 0, selections: { needed: ['a-door'], done: 0, failed: [] } }), /node world plan trip.*node world select trip/);
  assert.match(next({ takes: 0, selections: { needed: [], done: 0, failed: [] } }), /node world plan trip.*--canary/);
  // After selections exist, the plan was shown: selecting the rest goes straight on.
  assert.match(next({ takes: 0, selections: { needed: ['b-gate'], done: 1, failed: [] } }), /^node world select trip/);
});

test('the canary: never a plain render until it is approved', () => {
  const canary = state => ({ ids: ['a', 'b'], films: [], state, waiting: ['a'] });
  assert.match(next({ canary: canary('rendering'), byState: { ...done.byState, rendering: ['a'], unrendered: ['c'] } }), /^node world render trip --canary/);
  assert.match(next({ canary: canary('unjudged'), unscreened: ['a take 1'], byState: { ...done.byState, unrendered: ['c'] } }), /^node world screen trip/);
  assert.match(next({ canary: canary('unjudged'), unjudged: ['a take 1'], byState: { ...done.byState, unrendered: ['c'] } }), /^node world review trip/);
  assert.match(next({ canary: canary('rejected'), byState: { ...done.byState, rejected: ['a'], unrendered: ['c'] } }), /--only a$/);
  assert.match(next({ canary: canary('failed'), byState: { ...done.byState, failed: ['a'], unrendered: ['c'] } }), /^node world render trip --only a$/);
  // Approved: the rest of the world renders.
  assert.match(next({ byState: { ...done.byState, unrendered: ['c'] } }), /node world render trip$/);
});

test('while a render runs, the next step is to wait for it, never another render or a review', () => {
  const renderLock = { pid: 4242, startedAt: '2026-09-29T08:00:00.000Z', films: ['a'] };
  const canary = { ids: ['a', 'b'], films: [], state: 'rendering', waiting: ['a'] };
  const running = nextAction({ ...done, renderLock, canary, unscreened: ['b take 1'], unjudged: ['b take 1'], byState: { ...done.byState, rendering: ['a'] } });
  assert.match(running.why, /a render is running \(pid 4242, started 2026-09-29T08:00:00.000Z\)/);
  assert.match(running.command, /^wait for it to finish; meanwhile, screen the takes that have finished: node world screen trip/);
  assert.match(running.command, /node world render trip --canary picks up where it stopped/);
  assert.doesNotMatch(running.command, /review/);
  // Canary approved: the pick-up command is a plain render.
  assert.match(next({ renderLock, byState: { ...done.byState, rendering: ['c'] } }), /node world render trip picks up/);
});

test('one canary film finished while the other still renders: pick it up, not review', () => {
  const canary = { ids: ['a', 'b'], films: [], state: 'rendering', waiting: ['a'] };
  const command = next({ canary, unjudged: ['b take 1'], byState: { ...done.byState, rendering: ['a'], unjudged: ['b'] } });
  assert.match(command, /^node world render trip --canary/);
});

test('a made-up story is read by the editor before anything is spent, and again whenever its words change', () => {
  assert.match(next({ takes: 0, storyUnread: true, selections: { needed: ['a-door'], done: 0, failed: [] } }), /^node world story trip/);
  assert.match(next({ storyUnread: true, errors: [{}] }), /^node world lint/, 'a plan that does not lint comes first');
  assert.match(next({ storyUnread: true }), /^node world play/, 'once films exist, a later edit does not stop the world');
});
