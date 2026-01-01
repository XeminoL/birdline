import test from 'node:test';
import assert from 'node:assert/strict';
import { positionsAt, statesAt, landing, dragWork, dragConstant, GRAVITY, SHUTTLE_MASS } from '../site/physics/flight.mjs';
import { makeCamera, project, cameraFromCorners, rotationFromVector, LINE_CENTRE_CORNERS } from '../site/physics/camera.mjs';
import { fitFlight, landingWithSpread } from '../site/physics/fit.mjs';
import { call, normalCdf } from '../site/physics/verdict.mjs';

const PHONE_TURN = rotationFromVector([1.81, 0, 0]);
const PHONE_SPOT = [3.05, -3, 2];
const PHONE = makeCamera(1500, 960, 540, PHONE_TURN, PHONE_TURN.map((row) => -(row[0] * PHONE_SPOT[0] + row[1] * PHONE_SPOT[1] + row[2] * PHONE_SPOT[2])));

function seededNoise(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    const u = (state + 0.5) / 4294967296;
    state = (state * 1664525 + 1013904223) % 4294967296;
    const v = (state + 0.5) / 4294967296;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

test('no drag matches the projectile formula', () => {
  const start = [0, 0, 2, 3, 12, 9];
  const [p] = positionsAt(start, 0, [1.3]);
  assert.ok(Math.abs(p[0] - 3.9) < 1e-9);
  assert.ok(Math.abs(p[1] - 15.6) < 1e-9);
  assert.ok(Math.abs(p[2] - (2 + 9 * 1.3 - 0.5 * GRAVITY * 1.69)) < 1e-9);
});

test('falling from rest follows vt tanh(g t / vt)', () => {
  const vt = 6.8;
  for (const t of [0.2, 0.7, 1.5, 3]) {
    const [s] = statesAt([0, 0, 50, 0, 0, 0], vt, [t]);
    const expected = -vt * Math.tanh((GRAVITY * t) / vt);
    assert.ok(Math.abs(s[5] - expected) < 1e-9, `t=${t}`);
    const drop = ((vt * vt) / GRAVITY) * Math.log(Math.cosh((GRAVITY * t) / vt));
    assert.ok(Math.abs(50 - s[2] - drop) < 1e-9, `t=${t}`);
  }
});

test('energy lost equals the work of drag', () => {
  const vt = 6.8;
  const start = [0, 0, 1, 2, 25, 10];
  const steps = 4000;
  const duration = 1.2;
  const times = Array.from({ length: steps + 1 }, (_, i) => (duration * i) / steps);
  const states = statesAt(start, vt, times);
  const k = dragConstant(vt);
  let work = 0;
  for (let i = 0; i < steps; i++) {
    const speedCubed = (s) => Math.hypot(s[3], s[4], s[5]) ** 3;
    work -= 0.5 * k * (speedCubed(states[i]) + speedCubed(states[i + 1])) * (duration / steps);
  }
  const fromEnergy = dragWork(start, states[steps], SHUTTLE_MASS);
  assert.ok(Math.abs(fromEnergy - work) / Math.abs(work) < 1e-5);
});

test('landing stops at the floor', () => {
  const hit = landing([1, 1, 2.5, 0.5, 8, 4], 6.8);
  assert.ok(Math.abs(hit.point[2]) < 1e-12);
  const [above] = positionsAt([1, 1, 2.5, 0.5, 8, 4], 6.8, [hit.time - 0.01]);
  assert.ok(above[2] > 0);
});

test('camera comes back from four court corners', () => {
  const pixels = LINE_CENTRE_CORNERS.map((c) => project(PHONE, c));
  const camera = cameraFromCorners(pixels, 1920, 1080);
  assert.ok(Math.abs(camera.focal - 1500) < 1e-3);
  camera.centre.forEach((value, i) => assert.ok(Math.abs(value - PHONE.centre[i]) < 1e-5));
  const net = project(camera, [3.05, 6.7, 1.55]);
  const truth = project(PHONE, [3.05, 6.7, 1.55]);
  assert.ok(Math.hypot(net[0] - truth[0], net[1] - truth[1]) < 1e-3);
});

test('a noisy track gives back the landing point', () => {
  const noise = seededNoise(7);
  const start = [2.2, 1.0, 2.4, 0.9, 14, 7];
  const vt = 6.6;
  const truth = landing(start, vt);
  const times = Array.from({ length: 40 }, (_, i) => i / 30).filter((t) => t < truth.time - 0.05);
  const points = positionsAt(start, vt, times);
  const observations = times.map((t, i) => {
    const [u, v] = project(PHONE, points[i]);
    return { t, pixel: [u + noise(), v + noise()], camera: PHONE };
  });
  const flight = fitFlight(observations);
  const guess = landingWithSpread(flight);
  const miss = Math.hypot(guess.point[0] - truth.point[0], guess.point[1] - truth.point[1]);
  const spread = Math.sqrt(guess.covariance[0][0] + guess.covariance[1][1]);
  assert.ok(miss < 0.2, `miss ${miss}`);
  assert.ok(miss < 3 * spread, `miss ${miss} spread ${spread}`);
  assert.ok(flight.rmsPixels < 1.6);
});

test('the call reads the margin against the spread', () => {
  assert.ok(Math.abs(normalCdf(1.6448536) - 0.95) < 1e-6);
  const tight = [[1e-4, 0], [0, 1e-4]];
  assert.equal(call([3, 13.2], tight, 'singles').word, 'IN');
  assert.equal(call([3, 13.6], tight, 'singles').word, 'OUT');
  assert.equal(call([3, 13.41], [[1e-2, 0], [0, 1e-2]], 'singles').word, 'TOO CLOSE');
});