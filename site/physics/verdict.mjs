import { closestEdge } from './court.mjs';

export const CORK_RADIUS = 0.0125;
export const SURE = 0.95;

export function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = Math.exp(-0.5 * z * z) * 0.3989422804014327 * poly;
  return z >= 0 ? 1 - tail : tail;
}

export function call(landingPoint, spread, game) {
  const edge = closestEdge(landingPoint, game);
  const margin = edge.distance + CORK_RADIUS;
  const [nx, ny] = edge.normal;
  const variance = nx * nx * spread[0][0] + 2 * nx * ny * spread[0][1] + ny * ny * spread[1][1];
  const sigma = Math.sqrt(Math.max(variance, 1e-8));
  const chanceIn = normalCdf(margin / sigma);
  const word = chanceIn >= SURE ? 'IN' : chanceIn <= 1 - SURE ? 'OUT' : 'TOO CLOSE';
  return { word, chanceIn, margin, sigma, edge: edge.name };
}