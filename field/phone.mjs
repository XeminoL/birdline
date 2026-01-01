import { writeFileSync } from 'node:fs';
import { makeCamera, project, cameraFromCorners, homography, applyHomography, LINE_CENTRE_CORNERS } from '../site/physics/camera.mjs';
import { positionsAt, landing, TERMINAL_SPEED } from '../site/physics/flight.mjs';
import { fitFlight, landingWithSpread } from '../site/physics/fit.mjs';
import { call, CORK_RADIUS } from '../site/physics/verdict.mjs';
import { marginInside, WIDTH, LENGTH, NET_LINE, ALLEY } from '../site/physics/court.mjs';
import { cross, norm, scale, sub } from '../site/physics/linalg.mjs';

const SHOTS = Number(process.argv[2] ?? 200);
const SEED = 1003;
const IMAGE = [1920, 1080];
const FOCAL = 1450;
const PHONE_BACK = [5, 8];
const PHONE_HEIGHT = [1.4, 2.6];
const FPS = 30;
const CORNER_NOISE = 1.5;
const PIXEL_NOISE = 1.2;
const DROP_RATE = 0.15;
const TERMINAL_SPREAD = 0.4;
const MISSED_START = [0.08, 0.25];
const LINE_BAND = 0.3;
const GAME = 'singles';
const REPORT = new URL('./cache/phone-report.json', import.meta.url);

function generator(seed) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state + 0.5) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  const between = (a, b) => a + (b - a) * uniform();
  return { uniform, normal, between };
}

function lookAt(eye, target) {
  const forward = scale(sub(target, eye), 1 / norm(sub(target, eye)));
  const right = scale(cross(forward, [0, 0, 1]), 1 / norm(cross(forward, [0, 0, 1])));
  const down = cross(forward, right);
  const rotation = [right, down, forward];
  const translation = rotation.map((row) => -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2]));
  return makeCamera(FOCAL, IMAGE[0] / 2, IMAGE[1] / 2, rotation, translation);
}

function phoneCamera(rand) {
  const eye = [WIDTH / 2 + rand.between(-1, 1), -rand.between(...PHONE_BACK), rand.between(...PHONE_HEIGHT)];
  return lookAt(eye, [WIDTH / 2 + rand.between(-0.3, 0.3), rand.between(6, 8), 0]);
}

function targetNearLine(rand) {
  const side = Math.floor(rand.uniform() * 3);
  const offset = rand.between(-LINE_BAND, LINE_BAND);
  const farHalf = rand.uniform() < 0.5;
  const along = farHalf ? rand.between(NET_LINE + 0.5, LENGTH - 0.3) : rand.between(0.3, NET_LINE - 0.5);
  if (side === 0) return [ALLEY + offset, along, farHalf];
  if (side === 1) return [WIDTH - ALLEY - offset, along, farHalf];
  return [rand.between(ALLEY + 0.2, WIDTH - ALLEY - 0.2), farHalf ? LENGTH - offset : offset, farHalf];
}

function aimShot(rand, target, terminalSpeed) {
  const fromFar = !target[2];
  const hitter = [rand.between(1, WIDTH - 1), fromFar ? rand.between(9, 12.5) : rand.between(1, 4.5), rand.between(1.6, 2.9)];
  const style = rand.uniform();
  const lift = style < 0.4 ? rand.between(8, 14) : style < 0.7 ? rand.between(2, 6) : rand.between(-6, 0);
  const horizontal = [target[0] - hitter[0], target[1] - hitter[1]];
  const reach = norm(horizontal);
  let speed = 10;
  let guess = null;
  for (let round = 0; round < 40; round++) {
    const v = [(horizontal[0] / reach) * speed, (horizontal[1] / reach) * speed, lift];
    const hit = landing([...hitter, ...v], terminalSpeed);
    if (!hit) return null;
    const flown = Math.hypot(hit.point[0] - hitter[0], hit.point[1] - hitter[1]);
    guess = { start: [...hitter, ...v], hit };
    if (Math.abs(flown - reach) < 0.002) break;
    speed *= reach / Math.max(flown, 0.1);
    if (speed > 120) return null;
  }
  const crossesNet = (hitter[1] - NET_LINE) * (guess.hit.point[1] - NET_LINE) < 0;
  return crossesNet ? guess : null;
}

function observe(rand, camera, shot, terminalSpeed) {
  const startTime = rand.between(...MISSED_START);
  const lastTime = shot.hit.time - rand.uniform() / FPS;
  const times = [];
  for (let t = startTime; t < lastTime; t += 1 / FPS) if (rand.uniform() > DROP_RATE) times.push(t);
  const points = positionsAt(shot.start, terminalSpeed, times);
  return times
    .map((t, i) => ({ t, truth: points[i], pixel: project(camera, points[i]).map((v) => v + PIXEL_NOISE * rand.normal()) }))
    .filter((o) => o.pixel[0] >= 0 && o.pixel[0] < IMAGE[0] && o.pixel[1] >= 0 && o.pixel[1] < IMAGE[1]);
}

function trueCall(point) {
  return marginInside(point, GAME) + CORK_RADIUS >= 0 ? 'IN' : 'OUT';
}

function main() {
  const rand = generator(SEED);
  const rows = [];
  while (rows.length < SHOTS) {
    const truthCamera = phoneCamera(rand);
    const tapped = LINE_CENTRE_CORNERS.map((c) => project(truthCamera, c).map((v) => v + CORNER_NOISE * rand.normal()));
    if (tapped.some(([u, v]) => u < 0 || v < 0 || u >= IMAGE[0] || v >= IMAGE[1])) continue;
    const camera = cameraFromCorners(tapped, ...IMAGE);
    const terminalSpeed = TERMINAL_SPEED + TERMINAL_SPREAD * rand.normal();
    const target = targetNearLine(rand);
    const shot = aimShot(rand, target, terminalSpeed);
    if (!shot) continue;
    const seen = observe(rand, truthCamera, shot, terminalSpeed);
    if (seen.length < 10) continue;
    const flight = fitFlight(seen.map((o) => ({ t: o.t, pixel: o.pixel, camera })), { noise: PIXEL_NOISE });
    if (!flight) continue;
    const guess = landingWithSpread(flight, flight.t1 - flight.t0);
    if (!guess) continue;
    const ground = homography(LINE_CENTRE_CORNERS.map((c) => c.slice(0, 2)), tapped);
    const naive = applyHomography(invert3(ground), seen[seen.length - 1].pixel);
    const verdict = call(guess.point, guess.covariance, GAME);
    const truth = trueCall(shot.hit.point);
    rows.push({
      far: target[2],
      truth,
      word: verdict.word,
      naiveWord: trueCall(naive),
      miss: Math.hypot(guess.point[0] - shot.hit.point[0], guess.point[1] - shot.hit.point[1]),
      naiveMiss: Math.hypot(naive[0] - shot.hit.point[0], naive[1] - shot.hit.point[1]),
      sigma: verdict.sigma,
      guessMargin: verdict.margin,
      margin: marginInside(shot.hit.point, GAME) + CORK_RADIUS,
      points: seen.length,
    });
  }
  writeFileSync(REPORT, JSON.stringify(rows));
  summarise(rows);
}

function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}

function percentile(values, p) {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

function summarise(rows) {
  console.log(`simulated phone shots ${rows.length}, ${GAME} lines, landing within ${100 * LINE_BAND} cm of a line`);
  console.log('half        shots   miss cm med  p90   naive med  p90   wrong   unsure   naive wrong   line z p90');
  for (const [label, part] of [['near', rows.filter((r) => !r.far)], ['far', rows.filter((r) => r.far)], ['all', rows]]) {
    const wrong = part.filter((r) => r.word !== 'TOO CLOSE' && r.word !== r.truth).length;
    const unsure = part.filter((r) => r.word === 'TOO CLOSE').length;
    const naiveWrong = part.filter((r) => r.naiveWord !== r.truth).length;
    const z = part.map((r) => Math.abs(r.guessMargin - r.margin) / Math.max(r.sigma, 1e-4));
    console.log(
      `${label.padEnd(10)} ${String(part.length).padStart(6)} ${(100 * percentile(part.map((r) => r.miss), 0.5)).toFixed(1).padStart(12)} ${(100 * percentile(part.map((r) => r.miss), 0.9)).toFixed(1).padStart(5)}` +
        ` ${(100 * percentile(part.map((r) => r.naiveMiss), 0.5)).toFixed(1).padStart(11)} ${(100 * percentile(part.map((r) => r.naiveMiss), 0.9)).toFixed(1).padStart(5)}` +
        ` ${(100 * wrong / part.length).toFixed(1).padStart(6)}% ${(100 * unsure / part.length).toFixed(1).padStart(7)}% ${(100 * naiveWrong / part.length).toFixed(1).padStart(12)}% ${percentile(z, 0.9).toFixed(2).padStart(13)}`,
    );
  }
}

main();