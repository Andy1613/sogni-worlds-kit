import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256, sha256File } from './files.js';
import { worldFile } from './paths.js';
import { inspectAssetFile } from './integrity.js';

export const DIALOGUE_TURN_GAP = 0.35;
export const lineText = line => String(line !== null && typeof line === 'object' ? line.text ?? '' : line);
const textOf = lineText;

/** A place's lines as ordered runs of one voice each. */
export function voiceRuns(place) {
  const runs = [];
  for (const line of place.narration?.lines ?? []) {
    const voice = (line !== null && typeof line === 'object' && line.voice) || place.narration.voice;
    const last = runs.at(-1);
    if (last && last.voice === voice) last.lines.push(lineText(line));
    else runs.push({ voice, lines: [lineText(line)] });
  }
  return runs;
}

function voiceInput(plan, paths, name) {
  const voice = name ? plan.voices?.[name] ?? null : null;
  let referenceSha256 = null;
  if (voice?.clone) {
    const reference = worldFile(paths, voice.clone, `voices.${name}.clone`);
    const inspected = inspectAssetFile(paths, reference);
    if (inspected.state === 'current') referenceSha256 = inspected.sha256;
  } else if (voice?.design) {
    const anchor = join(paths.voices, `${name}.designed.wav`);
    const metaFile = join(paths.voices, `${name}.designed.json`);
    const sample = typeof voice.sample === 'string' && voice.sample.trim() ? voice.sample.replace(/\s+/g, ' ').trim()
      : 'Hello, and welcome. I will be your guide today. We will take our time, stop wherever something catches the eye, and I will tell you what happened there. Some of it is funny, some of it is quiet, and all of it is true.';
    if (existsSync(anchor) && existsSync(metaFile)) {
      let meta;
      try { meta = JSON.parse(readFileSync(metaFile, 'utf8')); } catch { meta = null; }
      const inspected = inspectAssetFile(paths, anchor);
      // A stale sentinel invalidates prior receipts when the designed sample or its metadata no longer matches.
      referenceSha256 = meta?.design === String(voice.design) && meta?.script === sample && inspected.state === 'current'
        ? inspected.sha256 : 'stale-designed-voice';
    }
  }
  const mode = !voice || voice.studio ? 'studio' : voice.design ? 'designed' : 'clone';
  const language = voice?.language ?? plan.language ?? 'auto';
  const settings = voice ? Object.fromEntries(Object.entries(voice).filter(([key]) => key !== 'label')) : null;
  return { name, voice, mode, language, referenceSha256, settings };
}

function partInputs(plan, paths, place, run) {
  const info = voiceInput(plan, paths, run.voice);
  const inputs = { kind: 'speech-part', lines: run.lines, voice: info.settings, mode: info.mode, language: info.language, referenceSha256: info.referenceSha256 };
  return { inputsHash: sha256(JSON.stringify(inputs)), lines: run.lines, text: run.lines.join(' '), voice: info.name,
    mode: info.mode, language: info.language, referenceSha256: info.referenceSha256 };
}

/** Current immutable inputs for one non-dialogue speech track. */
export function narrationInputs(plan, paths, place) {
  const runs = voiceRuns(place);
  if (runs.length !== 1 || !runs[0].lines.length) return null;
  const part = partInputs(plan, paths, place, runs[0]);
  return { ...part, inputsHash: sha256(JSON.stringify({ kind: 'narration', part: part.inputsHash })) };
}

/** Current inputs for each speaker turn and the joined dialogue timeline. */
export function conversationInputs(plan, paths, place) {
  const runs = voiceRuns(place);
  if (runs.length < 2) return null;
  const parts = runs.map(run => partInputs(plan, paths, place, run));
  const receiptDir = join(paths.audio, 'narration', ...(place.reveal ? ['reveals'] : []));
  const legacyLines = runs.flatMap(run => {
    const speaker = plan.voices?.[run.voice]?.label ?? (run.voice === place.narration.voice ? place.narration.speaker : undefined);
    return run.lines.map(text => ({ text, ...(speaker ? { speaker } : {}) }));
  });
  const voices = runs.map(run => run.voice);
  const trackedParts = parts.map((part, index) => ({ ...part, receiptPath: join(receiptDir, `${place.id}.part-${index + 1}.json`) }));
  return { inputsHash: sha256(JSON.stringify({ kind: 'conversation', parts: parts.map(part => part.inputsHash), turnGap: DIALOGUE_TURN_GAP, legacyLines })),
    parts: trackedParts, voices, legacyLines };
}

/** Current generation inputs for generated (not user-supplied) music. */
export function musicInputs(music) {
  if (!music || music.file) return null;
  const inputs = Object.fromEntries(['prompt', 'seconds', 'model', 'seed', 'bpm', 'keyscale', 'timesignature']
    .filter(key => music[key] !== undefined).map(key => [key, music[key]]));
  return { inputsHash: sha256(JSON.stringify({ kind: 'generated-music', ...inputs })), ...inputs };
}

/** Legacy receipts remain usable unless a field they recorded proves an input changed. */
export function staleAudio(receipt, current, artifactPath, paths) {
  if (receipt?.status !== 'completed' || !current) return null;
  const reasons = [];
  if (artifactPath !== undefined) {
    const inspected = artifactPath && paths ? inspectAssetFile(paths, artifactPath) : null;
    if (!inspected || inspected.state !== 'current') reasons.push('audio file missing');
    else if (receipt.sha256 && inspected.sha256 !== receipt.sha256) reasons.push('audio file changed');
  }
  if (receipt.inputsHash) return receipt.inputsHash === current.inputsHash ? (reasons.length ? reasons : null) : [...reasons, 'audio inputs changed'];
  // Older receipts lack a combined hash, so compare only the fields they actually recorded.
  if (current.parts) for (const [index, part] of current.parts.entries()) {
    if (!part.receiptPath || !existsSync(part.receiptPath)) continue;
    let partReceipt;
    try { partReceipt = JSON.parse(readFileSync(part.receiptPath, 'utf8')); } catch { continue; }
    const partReasons = staleAudio(partReceipt, part);
    if (partReasons) reasons.push(`speaker turn ${index + 1}: ${partReasons.join('; ')}`);
  }
  if (current.legacyLines && receipt.lines) {
    const old = receipt.lines.map(line => ({ text: textOf(line), ...(line?.speaker ? { speaker: line.speaker } : {}) }));
    if (JSON.stringify(old) !== JSON.stringify(current.legacyLines)) reasons.push('dialogue lines or speakers changed');
  }
  if (current.voices && receipt.voices && JSON.stringify(receipt.voices) !== JSON.stringify(current.voices)) reasons.push('dialogue speaker turns changed');
  if (current.text !== undefined && receipt.text !== undefined && receipt.text !== current.text) reasons.push('narration text changed');
  if (current.mode !== undefined && receipt.mode !== undefined && receipt.mode !== current.mode) reasons.push('voice mode changed');
  if (current.lines && receipt.lines && JSON.stringify(receipt.lines.map(textOf)) !== JSON.stringify(current.lines)) reasons.push('narration lines changed');
  if (current.prompt !== undefined && receipt.prompt !== undefined && receipt.prompt !== current.prompt) reasons.push('music prompt changed');
  if (current.seconds !== undefined && receipt.seconds !== undefined && receipt.seconds !== current.seconds) reasons.push('music duration changed');
  if (current.model !== undefined && receipt.model !== undefined && receipt.model !== current.model) reasons.push('music model changed');
  if (current.voice !== undefined && receipt.voice !== undefined && receipt.voice !== current.voice) reasons.push('voice changed');
  if (current.language !== undefined && receipt.language !== undefined && receipt.language !== current.language) reasons.push('narration language changed');
  if (current.referenceSha256 !== undefined && receipt.referenceSha256 !== undefined && receipt.referenceSha256 !== current.referenceSha256) reasons.push('voice reference changed');
  return reasons.length ? reasons : null;
}
