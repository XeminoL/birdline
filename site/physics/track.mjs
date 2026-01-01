import { fitFlight, predictPixel } from './fit.mjs';

export const MIN_STEP = 1.0;
export const MAX_STEP = 140;
export const SEED_BEND = 6;
export const GATE_BASE = 6;
export const GATE_SPEED_SHARE = 0.25;
export const MAX_MISSES = 2;
export const MIN_TRACK = 6;
export const SEED_POINTS = 6;
export const SEED_RMS = 2.5;
export const HIT_GATE = 7;
export const HIT_SIGMAS = 4;
export const REFIT_EVERY = 3;
export const MIN_FLIGHT_POINTS = 10;
export const MIN_TRAVEL_SHARE = 0.06;
export const MAX_RMS_SHARE = 1;
export const MAX_LAUNCH_SPEED = 150;
export const ROOM = { x: [-4, 10.1], y: [-6, 19.4], z: [0, 12] };
export const TERMINAL_RANGE = [4.5, 9.5];

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function bestSeed(frames, f, start, used) {
  let best = null;
  const middleFrame = frames[f + 1];
  const lastFrame = frames[f + 2];
  middleFrame.candidates.forEach((middle, j) => {
    if (used.has(`${f + 1}:${j}`)) return;
    const step = distance(start, middle);
    if (step < MIN_STEP || step > MAX_STEP) return;
    lastFrame.candidates.forEach((last, k) => {
      if (used.has(`${f + 2}:${k}`)) return;
      const bend = Math.hypot(last.x - 2 * middle.x + start.x, last.y - 2 * middle.y + start.y);
      if (bend > SEED_BEND + 0.15 * step) return;
      if (!best || bend < best.bend) best = { bend, picks: [[f + 1, j], [f + 2, k]] };
    });
  });
  return best;
}

function extend(frames, chain, used) {
  let misses = 0;
  let f = chain[chain.length - 1].frame;
  while (misses <= MAX_MISSES && f + 1 < frames.length) {
    f++;
    const [a, b, c] = chain.slice(-3);
    const span = f - c.frame;
    const vx = (c.x - b.x) / (c.frame - b.frame);
    const vy = (c.y - b.y) / (c.frame - b.frame);
    const ax = a ? ((c.x - b.x) / (c.frame - b.frame) - (b.x - a.x) / (b.frame - a.frame)) / ((c.frame - a.frame) / 2) : 0;
    const ay = a ? ((c.y - b.y) / (c.frame - b.frame) - (b.y - a.y) / (b.frame - a.frame)) / ((c.frame - a.frame) / 2) : 0;
    const guess = { x: c.x + vx * span + 0.5 * ax * span * span, y: c.y + vy * span + 0.5 * ay * span * span };
    const gate = GATE_BASE + GATE_SPEED_SHARE * Math.hypot(vx, vy) * span;
    let pick = -1;
    let pickDistance = gate;
    frames[f].candidates.forEach((cand, j) => {
      if (used.has(`${f}:${j}`)) return;
      const d = distance(cand, guess);
      if (d < pickDistance) {
        pick = j;
        pickDistance = d;
      }
    });
    if (pick < 0) {
      misses++;
      continue;
    }
    misses = 0;
    used.add(`${f}:${pick}`);
    chain.push({ frame: f, index: pick, ...frames[f].candidates[pick] });
  }
  return chain;
}

export function linkTracks(frames) {
  const used = new Set();
  const tracks = [];
  for (let f = 0; f + 2 < frames.length; f++) {
    frames[f].candidates.forEach((start, i) => {
      if (used.has(`${f}:${i}`)) return;
      const seed = bestSeed(frames, f, start, used);
      if (!seed) return;
      const chain = [{ frame: f, index: i, ...start }];
      used.add(`${f}:${i}`);
      for (const [g, j] of seed.picks) {
        used.add(`${g}:${j}`);
        chain.push({ frame: g, index: j, ...frames[g].candidates[j] });
      }
      extend(frames, chain, used);
      if (chain.length >= MIN_TRACK) tracks.push(chain);
      else chain.slice(1).forEach((p) => used.delete(`${p.frame}:${p.index}`));
    });
  }
  return tracks;
}

function observation(frames, point) {
  return { t: frames[point.frame].t, pixel: [point.x, point.y], camera: frames[point.frame].camera, frame: point.frame };
}

function travel(points) {
  const first = points[0].pixel ?? [points[0].x, points[0].y];
  return Math.max(...points.map((p) => {
    const q = p.pixel ?? [p.x, p.y];
    return Math.hypot(q[0] - first[0], q[1] - first[1]);
  }));
}

export function accepted(flight, noise, width) {
  return (
    flight.count >= MIN_FLIGHT_POINTS &&
    travel(flight.observations) >= MIN_TRAVEL_SHARE * width &&
    flight.rmsPixels <= MAX_RMS_SHARE * noise &&
    Math.hypot(flight.start[3], flight.start[4], flight.start[5]) <= MAX_LAUNCH_SPEED
  );
}

export function plausible(flight) {
  const [x, y, z] = flight.start;
  const inRoom = x >= ROOM.x[0] && x <= ROOM.x[1] && y >= ROOM.y[0] && y <= ROOM.y[1] && z >= ROOM.z[0] && z <= ROOM.z[1];
  const terminal = !flight.withDrag || (flight.terminalSpeed >= TERMINAL_RANGE[0] && flight.terminalSpeed <= TERMINAL_RANGE[1]);
  return inRoom && terminal;
}

export function splitFlights(frames, track, noise) {
  const points = track.map((p) => observation(frames, p));
  const flights = [];
  let i = 0;
  while (i + SEED_POINTS <= points.length) {
    let flight = fitFlight(points.slice(i, i + SEED_POINTS), { noise });
    if (!flight || flight.rmsPixels > SEED_RMS * noise || !plausible(flight)) {
      i++;
      continue;
    }
    let j = i + SEED_POINTS;
    let sinceFit = 0;
    while (j < points.length) {
      const [u, v] = predictPixel(flight, points[j].camera, points[j].t);
      const miss = Math.hypot(u - points[j].pixel[0], v - points[j].pixel[1]);
      if (miss > Math.max(HIT_GATE * noise, HIT_SIGMAS * flight.rmsPixels)) break;
      j++;
      sinceFit++;
      if (sinceFit >= REFIT_EVERY) {
        flight = fitFlight(points.slice(i, j), { noise, guess: flight }) ?? flight;
        sinceFit = 0;
      }
    }
    flight = fitFlight(points.slice(i, j), { noise, guess: flight }) ?? flight;
    flight.observations = points.slice(i, j);
    if (plausible(flight)) flights.push(flight);
    i = j;
  }
  return flights;
}

export function rally(frames, noise, width) {
  const tracks = linkTracks(frames).filter((track) => track.length >= MIN_FLIGHT_POINTS && travel(track) >= MIN_TRAVEL_SHARE * width);
  const flights = tracks.flatMap((track) => splitFlights(frames, track, noise)).filter((flight) => accepted(flight, noise, width));
  flights.sort((a, b) => a.t0 - b.t0);
  return { tracks, flights };
}