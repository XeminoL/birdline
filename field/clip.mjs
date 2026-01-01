import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { snapCorners, lineAgreement } from '../site/physics/snap.mjs';
import { cameraFromCorners, project, scaleCamera } from '../site/physics/camera.mjs';
import { lines } from '../site/physics/court.mjs';

const CACHE = new URL('./cache/', import.meta.url);
const GOOD_FIT_PIXELS = 4;
const GOOD_AGREEMENT = 0.6;
const CAMERA_REACH = 6;
const DENSE_FRAME_SHIFT = 1;

function readCsv(url) {
  const [head, ...rows] = readFileSync(url, 'utf8').trim().split(/\r?\n/);
  const keys = head.split(',');
  return rows.map((row) => Object.fromEntries(row.split(',').map((value, i) => [keys[i], value])));
}

export function loadClip(entry) {
  const folder = new URL(`${entry.clip}/`, CACHE);
  const meta = JSON.parse(readFileSync(new URL('meta.json', folder), 'utf8'));
  const gray = gunzipSync(readFileSync(new URL('gray.gz', folder)));
  const white = gunzipSync(readFileSync(new URL('white.gz', folder)));
  const workSize = meta.workWidth * meta.workHeight;
  const fullSize = meta.width * meta.height;
  const frames = Array.from({ length: meta.frames }, (_, k) => gray.subarray(k * workSize, (k + 1) * workSize));
  const whiteMaps = new Map(meta.whiteFrames.map((k, i) => [k, { values: white.subarray(i * fullSize, (i + 1) * fullSize), width: meta.width, height: meta.height }]));
  const dense = readCsv(new URL('dense.csv', folder))
    .filter((r) => r.Visibility === '1')
    .map((r) => ({ frame: Number(r.Frame) - DENSE_FRAME_SHIFT, x: Number(r.X), y: Number(r.Y) }))
    .filter((p) => p.frame >= 0);
  return { ...entry, meta, frames, whiteMaps, dense };
}

function calibrateAt(map, corners) {
  const snapped = snapCorners(map, corners);
  const camera = cameraFromCorners(snapped.corners, map.width, map.height);
  const agreement = lineAgreement(map, camera, lines(), project).overall;
  return { corners: snapped.corners, camera, agreement, good: camera.fitPixels < GOOD_FIT_PIXELS && agreement >= GOOD_AGREEMENT };
}

export function calibrate(clip) {
  const samples = new Map();
  const reference = clip.meta.reference;
  const keys = [...clip.whiteMaps.keys()].sort((a, b) => a - b);
  const start = calibrateAt(clip.whiteMaps.get(reference), clip.corners);
  samples.set(reference, start);
  for (const direction of [-1, 1]) {
    let previous = start.corners;
    const ordered = keys.filter((k) => (direction < 0 ? k < reference : k > reference));
    if (direction < 0) ordered.reverse();
    for (const k of ordered) {
      const sample = calibrateAt(clip.whiteMaps.get(k), previous);
      samples.set(k, sample);
      previous = sample.corners;
    }
  }
  return samples;
}

export function cameraForFrame(samples, frame, factor = 1) {
  let best = null;
  for (const [k, sample] of samples) {
    if (!sample.good || Math.abs(k - frame) > CAMERA_REACH) continue;
    if (!best || Math.abs(k - frame) < Math.abs(best.k - frame)) best = { k, sample };
  }
  if (!best) return null;
  return factor === 1 ? best.sample.camera : scaleCamera(best.sample.camera, factor);
}