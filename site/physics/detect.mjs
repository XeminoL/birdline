export const DIFF_THRESHOLD = 22;
export const MIN_AREA = 2;
export const MAX_AREA_SHARE = 0.0004;
export const MAX_CANDIDATES = 30;
export const MAX_ELONGATION = 6;

export function toGray(rgba, width, height) {
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  return out;
}

export function candidates(previous, current, next, width, height) {
  const size = width * height;
  const strength = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const c = current[i];
    const a = Math.abs(c - previous[i]);
    const b = Math.abs(c - next[i]);
    const m = a < b ? a : b;
    strength[i] = m > DIFF_THRESHOLD ? m : 0;
  }
  return blobs(strength, width, height);
}

function blobs(strength, width, height) {
  const maxArea = Math.max(MIN_AREA + 1, Math.round(MAX_AREA_SHARE * width * height));
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const found = [];
  for (let start = 0; start < strength.length; start++) {
    if (!strength[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let area = 0;
    let weight = 0;
    let sx = 0;
    let sy = 0;
    let peak = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    while (top > 0) {
      const index = stack[--top];
      const x = index % width;
      const y = (index - x) / width;
      const w = strength[index];
      area++;
      weight += w;
      sx += w * x;
      sy += w * y;
      if (w > peak) peak = w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const around = [index - 1, index + 1, index - width, index + width];
      for (let k = 0; k < 4; k++) {
        const n = around[k];
        if (n < 0 || n >= strength.length || seen[n] || !strength[n]) continue;
        if ((k === 0 && x === 0) || (k === 1 && x === width - 1)) continue;
        seen[n] = 1;
        stack[top++] = n;
      }
    }
    if (area < MIN_AREA || area > maxArea) continue;
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    if (Math.max(spanX, spanY) / Math.min(spanX, spanY) > MAX_ELONGATION) continue;
    found.push({ x: sx / weight + 0.5, y: sy / weight + 0.5, area, peak });
  }
  found.sort((a, b) => b.peak * Math.sqrt(b.area) - a.peak * Math.sqrt(a.area));
  return found.slice(0, MAX_CANDIDATES);
}