export const GRAVITY = 9.81;
export const AIR_DENSITY = 1.2;
export const SHUTTLE_MASS = 0.0052;
export const TERMINAL_SPEED = 6.8;
export const TERMINAL_SPEED_SD = 0.7;
export const STEP = 0.002;
export const MAX_FALL_TIME = 6;

export function dragConstant(terminalSpeed, mass = SHUTTLE_MASS) {
  return (mass * GRAVITY) / (terminalSpeed * terminalSpeed);
}

export function dragArea(terminalSpeed, mass = SHUTTLE_MASS) {
  return (2 * dragConstant(terminalSpeed, mass)) / AIR_DENSITY;
}

function acceleration(vx, vy, vz, terminalSpeed, out) {
  if (!terminalSpeed) {
    out[0] = 0;
    out[1] = 0;
    out[2] = -GRAVITY;
    return;
  }
  const factor = (GRAVITY * Math.hypot(vx, vy, vz)) / (terminalSpeed * terminalSpeed);
  out[0] = -factor * vx;
  out[1] = -factor * vy;
  out[2] = -GRAVITY - factor * vz;
}

function rk4(state, h, terminalSpeed, k) {
  const [x, y, z, vx, vy, vz] = state;
  acceleration(vx, vy, vz, terminalSpeed, k[0]);
  const v1 = [vx, vy, vz];
  const v2 = [vx + 0.5 * h * k[0][0], vy + 0.5 * h * k[0][1], vz + 0.5 * h * k[0][2]];
  acceleration(v2[0], v2[1], v2[2], terminalSpeed, k[1]);
  const v3 = [vx + 0.5 * h * k[1][0], vy + 0.5 * h * k[1][1], vz + 0.5 * h * k[1][2]];
  acceleration(v3[0], v3[1], v3[2], terminalSpeed, k[2]);
  const v4 = [vx + h * k[2][0], vy + h * k[2][1], vz + h * k[2][2]];
  acceleration(v4[0], v4[1], v4[2], terminalSpeed, k[3]);
  return [
    x + (h / 6) * (v1[0] + 2 * v2[0] + 2 * v3[0] + v4[0]),
    y + (h / 6) * (v1[1] + 2 * v2[1] + 2 * v3[1] + v4[1]),
    z + (h / 6) * (v1[2] + 2 * v2[2] + 2 * v3[2] + v4[2]),
    vx + (h / 6) * (k[0][0] + 2 * k[1][0] + 2 * k[2][0] + k[3][0]),
    vy + (h / 6) * (k[0][1] + 2 * k[1][1] + 2 * k[2][1] + k[3][1]),
    vz + (h / 6) * (k[0][2] + 2 * k[1][2] + 2 * k[2][2] + k[3][2]),
  ];
}

function workspace() {
  return [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
}

export function statesAt(start, terminalSpeed, times) {
  const order = times.map((t, i) => [t, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(times.length);
  const k = workspace();
  let state = [...start];
  let now = 0;
  for (const [target, index] of order) {
    const direction = target >= now ? 1 : -1;
    while (Math.abs(target - now) > 1e-12) {
      const h = direction * Math.min(STEP, Math.abs(target - now));
      state = rk4(state, h, terminalSpeed, k);
      now += h;
    }
    out[index] = state;
  }
  return out;
}

export function positionsAt(start, terminalSpeed, times) {
  return statesAt(start, terminalSpeed, times).map((s) => [s[0], s[1], s[2]]);
}

export function path(start, terminalSpeed, from, to, spacing = 0.01) {
  const times = [];
  for (let t = from; t < to; t += spacing) times.push(t);
  times.push(to);
  return positionsAt(start, terminalSpeed, times);
}

export function landing(start, terminalSpeed, from = 0) {
  const k = workspace();
  let state = statesAt(start, terminalSpeed, [from])[0];
  let now = from;
  if (state[2] <= 0) return { time: now, point: [state[0], state[1], 0], velocity: state.slice(3) };
  while (now - from < MAX_FALL_TIME) {
    const next = rk4(state, STEP, terminalSpeed, k);
    if (next[2] <= 0) {
      const share = state[2] / (state[2] - next[2]);
      const mix = (i) => state[i] + share * (next[i] - state[i]);
      return { time: now + share * STEP, point: [mix(0), mix(1), 0], velocity: [mix(3), mix(4), mix(5)] };
    }
    state = next;
    now += STEP;
  }
  return null;
}

export function kineticEnergy(velocity, mass = SHUTTLE_MASS) {
  return 0.5 * mass * (velocity[0] ** 2 + velocity[1] ** 2 + velocity[2] ** 2);
}

export function dragWork(start, end, mass = SHUTTLE_MASS) {
  const startEnergy = kineticEnergy(start.slice(3), mass) + mass * GRAVITY * start[2];
  const endEnergy = kineticEnergy(end.slice(3), mass) + mass * GRAVITY * end[2];
  return endEnergy - startEnergy;
}