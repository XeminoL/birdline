export const WIDTH = 6.1;
export const LENGTH = 13.4;
export const ALLEY = 0.46;
export const NET_LINE = 6.7;
export const SHORT_SERVICE = 1.98;
export const LONG_SERVICE_DOUBLES = 0.76;
export const NET_POST_HEIGHT = 1.55;
export const NET_CENTRE_HEIGHT = 1.524;
export const LINE_WIDTH = 0.04;

export const CORNERS = [
  [0, LENGTH, 0],
  [WIDTH, LENGTH, 0],
  [WIDTH, 0, 0],
  [0, 0, 0],
];

export function lines() {
  const across = [0, LONG_SERVICE_DOUBLES, NET_LINE - SHORT_SERVICE, NET_LINE + SHORT_SERVICE, LENGTH - LONG_SERVICE_DOUBLES, LENGTH];
  const segments = [
    [[0, 0, 0], [0, LENGTH, 0]],
    [[WIDTH, 0, 0], [WIDTH, LENGTH, 0]],
    [[ALLEY, 0, 0], [ALLEY, LENGTH, 0]],
    [[WIDTH - ALLEY, 0, 0], [WIDTH - ALLEY, LENGTH, 0]],
    [[WIDTH / 2, 0, 0], [WIDTH / 2, NET_LINE - SHORT_SERVICE, 0]],
    [[WIDTH / 2, NET_LINE + SHORT_SERVICE, 0], [WIDTH / 2, LENGTH, 0]],
  ];
  for (const y of across) segments.push([[0, y, 0], [WIDTH, y, 0]]);
  return segments;
}

export function netTop(samples = 24) {
  return Array.from({ length: samples + 1 }, (_, i) => {
    const x = (WIDTH * i) / samples;
    const sag = (NET_POST_HEIGHT - NET_CENTRE_HEIGHT) * (1 - Math.abs(x - WIDTH / 2) / (WIDTH / 2));
    return [x, NET_LINE, NET_POST_HEIGHT - sag];
  });
}

export function bounds(game) {
  const inset = game === 'singles' ? ALLEY : 0;
  return { left: inset, right: WIDTH - inset, near: 0, far: LENGTH };
}

export function marginInside(point, game) {
  const box = bounds(game);
  const [x, y] = point;
  return Math.min(x - box.left, box.right - x, y - box.near, box.far - y);
}

export function closestEdge(point, game) {
  const box = bounds(game);
  const [x, y] = point;
  const edges = [
    { name: 'left line', distance: x - box.left, normal: [1, 0] },
    { name: 'right line', distance: box.right - x, normal: [-1, 0] },
    { name: 'near back line', distance: y - box.near, normal: [0, 1] },
    { name: 'far back line', distance: box.far - y, normal: [0, -1] },
  ];
  return edges.reduce((best, edge) => (edge.distance < best.distance ? edge : best));
}