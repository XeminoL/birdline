import { readFileSync, writeFileSync } from 'node:fs';
import { loadClip, calibrate, cameraForFrame } from './clip.mjs';
import { fitFlight, predictPixel, positionAt } from '../site/physics/fit.mjs';
import { depth } from '../site/physics/camera.mjs';
import { candidates } from '../site/physics/detect.mjs';
import { rally } from '../site/physics/track.mjs';
import { solveLinear } from '../site/physics/linalg.mjs';

const FULL_NOISE = 3;
const WORK_NOISE = 1.5;
const HORIZONS = [5, 10];
const MIN_SEGMENT = 20;
const SEGMENT_TOLERANCE = 5;
const MAX_GAP = 3;
const MATCH_RADIUS = 8;
const CLIPS = new URL('./clips.json', import.meta.url);
const REPORT = new URL('./cache/report.json', import.meta.url);

function polyFit(times, values, degree) {
  const rows = times.map((t) => Array.from({ length: degree + 1 }, (_, p) => t ** p));
  const normal = rows[0].map((_, i) => rows[0].map((__, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)));
  const rhs = rows[0].map((_, i) => rows.reduce((s, r, k) => s + r[i] * values[k], 0));
  const coef = solveLinear(normal, rhs);
  return (t) => coef.reduce((s, c, p) => s + c * t ** p, 0);
}

function smooth(points, fps) {
  const t0 = points[0].frame;
  const times = points.map((p) => (p.frame - t0) / fps);
  const degree = Math.min(3, points.length - 1);
  const fx = polyFit(times, points.map((p) => p.x), degree);
  const fy = polyFit(times, points.map((p) => p.y), degree);
  return points.every((p, i) => Math.hypot(fx(times[i]) - p.x, fy(times[i]) - p.y) < SEGMENT_TOLERANCE);
}

function segments(dense, fps) {
  const out = [];
  let current = [];
  const close = () => {
    if (current.length >= MIN_SEGMENT) out.push(current);
  };
  for (const point of dense) {
    if (!point.camera || (current.length && point.frame - current[current.length - 1].frame > MAX_GAP)) {
      close();
      current = point.camera ? [point] : [];
      continue;
    }
    const trial = [...current, point];
    if (trial.length <= 4 || smooth(trial, fps)) current = trial;
    else {
      close();
      current = [point];
    }
  }
  close();
  return out;
}

function forecast(clip, samples) {
  const fps = clip.meta.fps;
  const dense = clip.dense.map((p) => ({ ...p, camera: cameraForFrame(samples, p.frame) }));
  const rows = [];
  for (const segment of segments(dense, fps)) {
    const last = segment[segment.length - 1].frame - Math.max(...HORIZONS);
    const train = segment.filter((p) => p.frame <= last);
    const tests = HORIZONS.map((h) => segment.find((p) => p.frame === last + h));
    if (tests.some((p) => !p) || train.length < 10) continue;
    const observations = train.map((p) => ({ t: p.frame / fps, pixel: [p.x, p.y], camera: p.camera }));
    const drag = fitFlight(observations, { noise: FULL_NOISE });
    const plain = fitFlight(observations, { noise: FULL_NOISE, withDrag: false });
    if (!drag || !plain) continue;
    const t0 = train[0].frame / fps;
    const fx = polyFit(train.map((p) => p.frame / fps - t0), train.map((p) => p.x), 2);
    const fy = polyFit(train.map((p) => p.frame / fps - t0), train.map((p) => p.y), 2);
    const errors = tests.map((p) => {
      const t = p.frame / fps;
      const miss = (pixel) => Math.hypot(pixel[0] - p.x, pixel[1] - p.y);
      const metres = depth(p.camera, positionAt(drag, t)) / p.camera.focal;
      return {
        drag: miss(predictPixel(drag, p.camera, t)),
        plain: miss(predictPixel(plain, p.camera, t)),
        parabola: miss([fx(t - t0), fy(t - t0)]),
        metresPerPixel: metres,
      };
    });
    rows.push({ clip: clip.clip, points: train.length, terminalSpeed: drag.terminalSpeed, rms: drag.rmsPixels, errors });
  }
  return rows;
}

function tracking(clip, samples) {
  const fps = clip.meta.fps;
  const { workWidth: width, workHeight: height } = clip.meta;
  const factor = width / clip.meta.width;
  const frames = clip.frames.map((_, k) => {
    const camera = cameraForFrame(samples, k, factor);
    const inside = camera && k > 0 && k < clip.frames.length - 1;
    return { t: k / fps, camera, candidates: inside ? candidates(clip.frames[k - 1], clip.frames[k], clip.frames[k + 1], width, height) : [] };
  });
  const started = Date.now();
  const result = rally(frames, WORK_NOISE, width);
  const seconds = (Date.now() - started) / 1000;
  const truth = new Map(clip.dense.map((p) => [p.frame, p]));
  const near = (frame, x, y) => {
    const p = truth.get(frame);
    return p && Math.hypot(p.x - x / factor, p.y - y / factor) < MATCH_RADIUS;
  };
  const scored = clip.dense.filter((p) => frames[p.frame]?.camera);
  const seen = scored.filter((p) => frames[p.frame].candidates.some((c) => near(p.frame, c.x, c.y))).length;
  const flightPoints = result.flights.flatMap((f) => f.observations);
  const onShuttle = flightPoints.filter((o) => near(o.frame, o.pixel[0], o.pixel[1]));
  const covered = new Set(onShuttle.map((o) => o.frame)).size;
  const speeds = result.flights.map((f) => Math.hypot(f.start[3], f.start[4], f.start[5]) * 3.6);
  return {
    clip: clip.clip,
    truthFrames: scored.length,
    candidateRecall: scored.length ? seen / scored.length : 0,
    flightRecall: scored.length ? covered / scored.length : 0,
    flightPrecision: flightPoints.length ? onShuttle.length / flightPoints.length : 0,
    flights: result.flights.length,
    tracks: result.tracks.length,
    meanCandidates: frames.reduce((s, f) => s + f.candidates.length, 0) / frames.length,
    seconds,
    speeds,
  };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : NaN;
};
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN;
};

function main() {
  const wanted = process.argv.slice(2);
  const entries = JSON.parse(readFileSync(CLIPS, 'utf8')).filter((c) => !c.skip && (!wanted.length || wanted.includes(c.clip)));
  const report = { calibration: [], forecast: [], tracking: [] };
  for (const entry of entries) {
    const clip = loadClip(entry);
    const samples = calibrate(clip);
    const reference = samples.get(clip.meta.reference);
    const goodShare = [...samples.values()].filter((s) => s.good).length / samples.size;
    report.calibration.push({ clip: clip.clip, focal: reference.camera.focal, agreement: reference.agreement, fitPixels: reference.camera.fitPixels, goodShare });
    const rows = goodShare > 0 ? forecast(clip, samples) : [];
    const track = goodShare > 0 ? tracking(clip, samples) : null;
    report.forecast.push(...rows);
    if (track) report.tracking.push(track);
    console.log(
      `${clip.clip.padEnd(9)} agree ${reference.agreement.toFixed(2)}  good ${(100 * goodShare).toFixed(0).padStart(3)}%  flights ${String(rows.length).padStart(2)}` +
        (track ? `  seen ${(100 * track.candidateRecall).toFixed(0).padStart(3)}%  tracked ${(100 * track.flightRecall).toFixed(0).padStart(3)}%  right ${(100 * track.flightPrecision).toFixed(0).padStart(3)}%  ${track.seconds.toFixed(1)} s` : ''),
    );
  }
  writeFileSync(REPORT, JSON.stringify(report));
  const usable = report.calibration.filter((c) => c.goodShare > 0).length;
  console.log(`\nclips calibrated ${usable} of ${report.calibration.length}, flights scored ${report.forecast.length}`);
  HORIZONS.forEach((h, i) => {
    console.log(`after ${(h / 25).toFixed(1)} s       median px   p90 px   median cm   p90 cm`);
    for (const model of ['drag', 'plain', 'parabola']) {
      const px = report.forecast.map((r) => r.errors[i][model]);
      const cm = report.forecast.map((r) => 100 * r.errors[i][model] * r.errors[i].metresPerPixel);
      console.log(`  ${model.padEnd(10)} ${median(px).toFixed(1).padStart(10)} ${percentile(px, 0.9).toFixed(1).padStart(8)} ${median(cm).toFixed(1).padStart(11)} ${percentile(cm, 0.9).toFixed(1).padStart(8)}`);
    }
  });
  const sum = (key) => report.tracking.reduce((s, t) => s + t[key] * t.truthFrames, 0) / report.tracking.reduce((s, t) => s + t.truthFrames, 0);
  console.log(`\nshuttle seen as a candidate ${(100 * sum('candidateRecall')).toFixed(1)}%, on a physics flight ${(100 * sum('flightRecall')).toFixed(1)}%, flight points on the shuttle ${(100 * sum('flightPrecision')).toFixed(1)}%`);
  const speeds = report.tracking.flatMap((t) => t.speeds);
  console.log(`launch speed km/h: median ${median(speeds).toFixed(0)}, p90 ${percentile(speeds, 0.9).toFixed(0)}, max ${Math.max(...speeds).toFixed(0)} over ${speeds.length} flights`);
}

main();