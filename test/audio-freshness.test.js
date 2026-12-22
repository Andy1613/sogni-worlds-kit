import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { narrationInputs, conversationInputs, musicInputs, staleAudio } from '../cli/lib/audio-freshness.js';
import { tempDir, pathsAt } from './helpers.js';

test('single-voice narration freshness follows its words, voice settings and reference bytes', () => {
  const paths = pathsAt(tempDir('audio-freshness'), 'audio');
  mkdirSync(paths.voices, { recursive: true });
  const reference = join(paths.voices, 'guide.wav');
  writeFileSync(reference, 'voice one');
  const plan = { language: 'en', voices: { guide: { clone: 'voices/guide.wav', transcript: 'Anchor words' } } };
  const place = { id: 'a', narration: { voice: 'guide', lines: ['Hello.'] } };
  const first = narrationInputs(plan, paths, place);
  assert.ok(first.inputsHash);
  assert.notEqual(narrationInputs(plan, paths, { ...place, narration: { ...place.narration, lines: ['Goodbye.'] } }).inputsHash, first.inputsHash);
  writeFileSync(reference, 'voice two');
  assert.notEqual(narrationInputs(plan, paths, place).inputsHash, first.inputsHash);
  assert.deepEqual(staleAudio({ status: 'completed', inputsHash: first.inputsHash }, narrationInputs(plan, paths, place)), ['audio inputs changed']);
});

test('dialogue fingerprints each speaker part and the ordered joined timeline', () => {
  const paths = pathsAt(tempDir('audio-conversation'), 'audio-conversation');
  const plan = { voices: { caller: { studio: 'serena', label: 'Caller' }, hero: { studio: 'serena', label: 'Hero' } } };
  const place = { id: 'call', narration: { voice: 'caller', lines: ['Hello.', { voice: 'hero', text: 'Who is this?' }] } };
  const original = conversationInputs(plan, paths, place);
  assert.equal(original.parts.length, 2);
  assert.equal(staleAudio({ status: 'completed', voices: original.voices, lines: original.legacyLines }, original), null);
  const changed = conversationInputs(plan, paths, { ...place, narration: { ...place.narration, lines: ['Hello again.', { voice: 'hero', text: 'Who is this?' }] } });
  assert.notEqual(changed.parts[0].inputsHash, original.parts[0].inputsHash);
  assert.equal(changed.parts[1].inputsHash, original.parts[1].inputsHash, 'unchanged turns remain reusable');
  assert.notEqual(changed.inputsHash, original.inputsHash, 'the joined timeline changes');
  assert.ok(staleAudio({ status: 'completed', voices: original.voices, lines: original.legacyLines }, changed));
});

test('legacy dialogue receipts consult stored per-speaker input details', async () => {
  const paths = pathsAt(tempDir('audio-conversation-legacy'), 'audio-conversation-legacy');
  const plan = { voices: { caller: { studio: 'serena', label: 'Caller' }, hero: { studio: 'serena', label: 'Hero' } } };
  const place = { id: 'call', narration: { voice: 'caller', lines: ['Hello.', { voice: 'hero', text: 'Who is this?' }] } };
  const current = conversationInputs(plan, paths, place);
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(paths.audio, 'narration'), { recursive: true });
  writeFileSync(join(paths.audio, 'narration', 'call.part-1.json'), JSON.stringify({ status: 'completed', voice: 'caller', mode: 'studio',
    text: 'Hello.', lines: ['Hello.'], referenceSha256: 'old-reference' }));
  const legacy = { status: 'completed', voices: current.voices, lines: current.legacyLines };
  assert.deepEqual(staleAudio(legacy, current), ['speaker turn 1: voice reference changed']);
});

test('a close-look line uses the same freshness inputs as place narration', () => {
  const paths = pathsAt(tempDir('audio-reveal'), 'audio-reveal');
  const plan = { voices: { guide: { studio: 'serena' } } };
  const reveal = { id: 'a-door', reveal: true, narration: { voice: 'guide', lines: ['It was hidden here.'] } };
  assert.ok(narrationInputs(plan, paths, reveal).inputsHash);
});

test('a designed voice whose saved anchor no longer matches the plan is stale', () => {
  const paths = pathsAt(tempDir('audio-anchor'), 'audio-anchor');
  mkdirSync(paths.voices, { recursive: true });
  writeFileSync(join(paths.voices, 'guide.designed.wav'), 'old anchor');
  writeFileSync(join(paths.voices, 'guide.designed.json'), JSON.stringify({ design: 'Old design', script: 'A sample.' }));
  const plan = { voices: { guide: { design: 'New design', sample: 'A sample.' } } };
  const current = narrationInputs(plan, paths, { id: 'a', narration: { voice: 'guide', lines: ['Hello.'] } });
  assert.deepEqual(staleAudio({ status: 'completed', voice: 'guide', mode: 'designed', referenceSha256: 'old hash' }, current), ['voice reference changed']);
});

test('dialogue is left for its own tracking slice', () => {
  const paths = pathsAt(tempDir('audio-dialogue'), 'dialogue');
  const plan = { voices: { one: { studio: 'serena' }, two: { studio: 'serena' } } };
  const place = { id: 'call', narration: { voice: 'one', lines: ['Hello.', { voice: 'two', text: 'Who is this?' }] } };
  assert.equal(narrationInputs(plan, paths, place), null);
});

test('generated music freshness follows generation settings while user tracks stay out of scope', () => {
  const music = { prompt: 'Quiet strings', seconds: 90, model: 'minimax_music3' };
  const made = musicInputs(music);
  assert.ok(made.inputsHash);
  assert.notEqual(musicInputs({ ...music, prompt: 'Bright brass' }).inputsHash, made.inputsHash);
  assert.equal(musicInputs({ file: 'music/owned.mp3' }), null);
});

test('legacy audio receipts only become stale when recorded inputs prove a change', () => {
  const current = { text: 'New line', lines: ['New line'], voice: 'guide' };
  assert.deepEqual(staleAudio({ status: 'completed', text: 'Old line', lines: ['Old line'] }, current), ['narration text changed', 'narration lines changed']);
  assert.equal(staleAudio({ status: 'completed', mp3: 'old.mp3' }, current), null);
});
