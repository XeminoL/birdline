import { project, ray } from './camera.mjs';
import { positionsAt, landing, statesAt, TERMINAL_SPEED, TERMINAL_SPEED_SD, GRAVITY } from './flight.mjs';
import { levenbergMarquardt, covariance, jacobian } from './solve.mjs';
import { add, scale, sub, matmul, transpose } from './linalg.mjs';

export const PIXEL_NOISE = 1.5;
const START_DEPTHS = [6, 10, 15, 21, 28, 36];
const MIN_TERMINAL_SPEED = 2;

function residualFunction(observations, withDrag, noise) {
  const t0 = observations[0].t;
  const times = observations.map((o) => o.t - t0);
  return (q) => {
    const speed = withDrag ? q[6] : 0;
    if (withDrag && speed < MIN_TERMINAL_SPEED) return new Array(2 * observations.length + 1).fill(1e4);
    const points = positionsAt(q.slice(0, 6), speed, times);
    const out = [];
    observations.forEach((o, i) => {
      const [u, v] = project(o.camera, points[i]);
      out.push((u - o.pixel[0]) / noise, (v - o.pixel[1]) / noise);
    });
    if (withDrag) out.push((q[6] - TERMINAL_SPEED) / TERMINAL_SPEED_SD);
    return out;
  };
}

function startingPoints(observations, withDrag) {
  const first = observations[0];
  const later = observations[Math.min(3, observations.length - 1)];
  const dt = later.t - first.t;
  return START_DEPTHS.map((distance) => {
    const a = ray(first.camera, first.pixel);
    const b = ray(later.camera, later.pixel);
    const p = add(a.origin, scale(a.direction, distance));
    const q = add(b.origin, scale(b.direction, distance));
    const velocity = scale(sub(q, p), 1 / dt);
    velocity[2] += 0.5 * GRAVITY * dt;
    return withDrag ? [...p, ...velocity, TERMINAL_SPEED] : [...p, ...velocity];
  });
}

export function fitFlight(observations, { withDrag = true, noise = PIXEL_NOISE, guess = null } = {}) {
  if (observations.length < 4) return null;
  const residuals = residualFunction(observations, withDrag, noise);
  let best = null;
  const starts = guess ? [shiftGuess(guess, observations[0].t, withDrag)] : startingPoints(observations, withDrag);
  for (const start of starts) {
    const fit = levenbergMarquardt(residuals, start);
    if (fit && (!best || fit.cost < best.cost)) best = fit;
  }
  if (!best) return null;
  const pixelTerms = best.residuals.slice(0, 2 * observations.length);
  const rms = noise * Math.sqrt(pixelTerms.reduce((s, r) => s + r * r, 0) / pixelTerms.length);
  const inflation = Math.max(1, rms / noise);
  return {
    t0: observations[0].t,
    start: best.x.slice(0, 6),
    terminalSpeed: withDrag ? best.x[6] : 0,
    params: best.x,
    rmsPixels: rms,
    covariance: covariance(best, inflation),
    withDrag,
    noise,
    count: observations.length,
    t1: observations[observations.length - 1].t,
  };
}

function shiftGuess(flight, t0, withDrag) {
  const state = statesAt(flight.start, flight.terminalSpeed, [t0 - flight.t0])[0];
  return withDrag ? [...state, flight.terminalSpeed] : state;
}

export function positionAt(flight, t) {
  return positionsAt(flight.start, flight.terminalSpeed, [t - flight.t0])[0];
}

export function stateAt(flight, t) {
  return statesAt(flight.start, flight.terminalSpeed, [t - flight.t0])[0];
}

export function predictPixel(flight, camera, t) {
  return project(camera, positionAt(flight, t));
}

function landingFromParams(q, withDrag, from) {
  const hit = landing(q.slice(0, 6), withDrag ? q[6] : 0, from);
  return hit ? [hit.point[0], hit.point[1]] : [NaN, NaN];
}

export function landingWithSpread(flight, from = 0) {
  const hit = landing(flight.start, flight.terminalSpeed, from);
  if (!hit || !flight.covariance) return null;
  const jac = jacobian((q) => landingFromParams(q, flight.withDrag, from), flight.params);
  const spread = matmul(matmul(jac, flight.covariance), transpose(jac));
  return { point: hit.point, time: flight.t0 + hit.time, velocity: hit.velocity, covariance: spread };
}