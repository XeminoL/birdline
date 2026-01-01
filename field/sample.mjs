import { writeFileSync } from 'node:fs';
import { makeCamera, project } from '../site/physics/camera.mjs';
import { positionsAt, landing } from '../site/physics/flight.mjs';
import { CORNERS, WIDTH, ALLEY, NET_LINE, marginInside, closestEdge } from '../site/physics/court.mjs';
import { cross, norm, scale, sub } from '../site/physics/linalg.mjs';
import { CORK_RADIUS } from '../site/physics/verdict.mjs';

const IMAGE = [1280, 720];
const FPS = 30;
const FOCAL = 820;
const EYE = [3.4, -4.9, 3.1];
const LOOK_AT = [3.05, 7.6, 0.6];
const TERMINAL_SPEED = 6.6;
const SUBFRAMES = 5;
const SHUTTER = 1 / 90;
const LEAD = 0.8;
const REST = 1.2;
const FIRST_HIT = [1.6, 1.4, 2.3];
const FIRST_TARGET = [2.2, 12.6];
const FIRST_LIFT = 12.5;
const RETURN_HEIGHT = 2.4;
const LAST_TARGET = [WIDTH - ALLEY - 0.17, 2.4];
const LAST_LIFT = 3.5;
const REST_HEIGHT = 0.025;
const OUT = new URL('./sample.json', import.meta.url);

function lookAt(eye, target) {
  const forward = scale(sub(target, eye), 1 / norm(sub(target, eye)));
  const right = scale(cross(forward, [0, 0, 1]), 1 / norm(cross(forward, [0, 0, 1])));
  const down = cross(forward, right);
  const rotation = [right, down, forward];
  const translation = rotation.map((row) => -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2]));
  return makeCamera(FOCAL, IMAGE[0] / 2, IMAGE[1] / 2, rotation, translation);
}

function aim(from, target, lift) {
  const horizontal = [target[0] - from[0], target[1] - from[1]];
  const reach = Math.hypot(...horizontal);
  let speed = 10;
  for (let round = 0; round < 60; round++) {
    const start = [...from, (horizontal[0] / reach) * speed, (horizontal[1] / reach) * speed, lift];
    const hit = landing(start, TERMINAL_SPEED);
    const flown = Math.hypot(hit.point[0] - from[0], hit.point[1] - from[1]);
    if (Math.abs(flown - reach) < 1e-4) return { start, hit };
    speed *= reach / flown;
  }
  throw new Error('shot did not converge');
}

function interceptTime(shot) {
  for (let t = 0.05; t < shot.hit.time; t += 0.002) {
    const [p, q] = positionsAt(shot.start, TERMINAL_SPEED, [t, t + 0.002]);
    if (p[1] > NET_LINE + 2 && q[2] < p[2] && q[2] <= RETURN_HEIGHT) return t;
  }
  throw new Error('no return point');
}

function main() {
  const camera = lookAt(EYE, LOOK_AT);
  const first = aim(FIRST_HIT, FIRST_TARGET, FIRST_LIFT);
  const swap = interceptTime(first);
  const returnPoint = positionsAt(first.start, TERMINAL_SPEED, [swap])[0];
  const last = aim(returnPoint, LAST_TARGET, LAST_LIFT);
  const lastStart = LEAD + swap;
  const touchdown = lastStart + last.hit.time;
  const end = touchdown + REST;
  const rest = [last.hit.point[0], last.hit.point[1], REST_HEIGHT];
  const where = (t) => {
    if (t < LEAD) return null;
    if (t < lastStart) return positionsAt(first.start, TERMINAL_SPEED, [t - LEAD])[0];
    if (t < touchdown) return positionsAt(last.start, TERMINAL_SPEED, [t - lastStart])[0];
    return rest;
  };
  const frames = [];
  for (let i = 0; i * (1 / FPS) < end; i++) {
    const t = i / FPS;
    const shots = [];
    for (let k = 0; k < SUBFRAMES; k++) {
      const p = where(t + (k * SHUTTER) / (SUBFRAMES - 1));
      if (p) shots.push({ pixel: project(camera, p), depth: camera.rotation[2].reduce((s, r, j) => s + r * (p[j] - camera.centre[j]), 0), behindNet: p[1] > NET_LINE });
    }
    frames.push(shots);
  }
  const point = last.hit.point;
  const truth = {
    point,
    insideSingles: marginInside(point, 'singles') + CORK_RADIUS,
    edge: closestEdge(point, 'singles').name,
    launchSpeed: Math.hypot(...last.start.slice(3)),
    touchdown,
  };
  writeFileSync(OUT, JSON.stringify({ size: IMAGE, fps: FPS, matrix: camera.matrix, focal: FOCAL, eye: EYE, corners: CORNERS.map((c) => project(camera, c)), truth, frames }));
  console.log(`frames ${frames.length}, lands ${point[0].toFixed(3)} ${point[1].toFixed(3)} at ${touchdown.toFixed(2)} s, ${(100 * truth.insideSingles).toFixed(1)} cm inside the ${truth.edge}`);
}

main();