const SEARCH = 14;
const SAMPLES = 60;
const EDGE_TRIM = 0.08;
const MIN_PEAK = 150;
const PEAK_BAND = 40;
const MIN_POINTS = 20;
const AGREE_SAMPLES = 40;
const AGREE_RADIUS = 3;
const AGREE_LEVEL = 0.75;

export function whiteness(rgba, width, height) {
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const low = Math.min(r, g, b);
    const high = Math.max(r, g, b);
    out[i] = low - 0.5 * (high - low);
  }
  return { values: out, width, height };
}

function fitLine(points) {
  let kept = points;
  for (let round = 0; round < 3; round++) {
    const line = principal(kept);
    const offsets = kept.map((p) => (p[0] - line.centre[0]) * line.normal[0] + (p[1] - line.centre[1]) * line.normal[1]);
    const sorted = offsets.map(Math.abs).sort((a, b) => a - b);
    const limit = Math.max(2, 2.5 * sorted[Math.floor(sorted.length / 2)]);
    kept = kept.filter((_, i) => Math.abs(offsets[i]) < limit);
    if (kept.length < 3) return null;
  }
  return { ...principal(kept), count: kept.length };
}

function principal(points) {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p[0], 0) / n;
  const cy = points.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxx += (x - cx) ** 2;
    sxy += (x - cx) * (y - cy);
    syy += (y - cy) ** 2;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const direction = [Math.cos(angle), Math.sin(angle)];
  return { centre: [cx, cy], direction, normal: [-direction[1], direction[0]] };
}

export function snapLine(map, a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const direction = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const normal = [-direction[1], direction[0]];
  const points = [];
  for (let i = 0; i < SAMPLES; i++) {
    const share = EDGE_TRIM + ((1 - 2 * EDGE_TRIM) * i) / (SAMPLES - 1);
    const base = [a[0] + share * (b[0] - a[0]), a[1] + share * (b[1] - a[1])];
    const values = [];
    let inside = true;
    for (let k = -SEARCH; k <= SEARCH; k++) {
      const x = Math.round(base[0] + k * normal[0]);
      const y = Math.round(base[1] + k * normal[1]);
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
        inside = false;
        break;
      }
      values.push(map.values[y * map.width + x]);
    }
    if (!inside) continue;
    const peak = Math.max(...values);
    if (peak < MIN_PEAK) continue;
    let weight = 0;
    let offset = 0;
    values.forEach((value, j) => {
      const w = Math.max(0, value - (peak - PEAK_BAND));
      weight += w;
      offset += w * (j - SEARCH);
    });
    const shift = offset / weight;
    points.push([base[0] + shift * normal[0], base[1] + shift * normal[1]]);
  }
  if (points.length < MIN_POINTS) return null;
  const line = fitLine(points);
  return line && line.count >= MIN_POINTS ? line : null;
}

function guessLine(a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const direction = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], direction, normal: [-direction[1], direction[0]], count: 0 };
}

function meet(p, q) {
  const det = p.direction[0] * -q.direction[1] + q.direction[0] * p.direction[1];
  const dx = q.centre[0] - p.centre[0];
  const dy = q.centre[1] - p.centre[1];
  const s = (dx * -q.direction[1] + q.direction[0] * dy) / det;
  return [p.centre[0] + s * p.direction[0], p.centre[1] + s * p.direction[1]];
}

export function snapCorners(map, corners) {
  const [farLeft, farRight, nearRight, nearLeft] = corners;
  const pairs = { far: [farLeft, farRight], right: [farRight, nearRight], near: [nearLeft, nearRight], left: [farLeft, nearLeft] };
  const lines = {};
  const snapped = {};
  for (const [name, [a, b]] of Object.entries(pairs)) {
    const found = snapLine(map, a, b);
    lines[name] = found ?? guessLine(a, b);
    snapped[name] = Boolean(found);
  }
  return {
    corners: [meet(lines.far, lines.left), meet(lines.far, lines.right), meet(lines.near, lines.right), meet(lines.near, lines.left)],
    snapped,
  };
}

export function lineAgreement(map, camera, segments, projectPoint) {
  const shares = [];
  for (const [a, b] of segments) {
    let hits = 0;
    let total = 0;
    for (let i = 1; i < AGREE_SAMPLES; i++) {
      const share = i / AGREE_SAMPLES;
      const point = [a[0] + share * (b[0] - a[0]), a[1] + share * (b[1] - a[1]), 0];
      const [u, v] = projectPoint(camera, point);
      if (u < AGREE_RADIUS || v < AGREE_RADIUS || u >= map.width - AGREE_RADIUS || v >= map.height - AGREE_RADIUS) continue;
      total++;
      let best = -Infinity;
      for (let dy = -AGREE_RADIUS; dy <= AGREE_RADIUS; dy++) {
        for (let dx = -AGREE_RADIUS; dx <= AGREE_RADIUS; dx++) {
          const value = map.values[(Math.round(v) + dy) * map.width + Math.round(u) + dx];
          if (value > best) best = value;
        }
      }
      if (best >= AGREE_LEVEL * MIN_PEAK) hits++;
    }
    if (total >= AGREE_SAMPLES / 2) shares.push(hits / total);
  }
  if (!shares.length) return { overall: 0, worst: 0 };
  return { overall: shares.reduce((s, v) => s + v, 0) / shares.length, worst: Math.min(...shares) };
}