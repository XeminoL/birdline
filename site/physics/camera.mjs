import { solveLinear, matmul, matvec, transpose, inverse, norm, cross, scale, sub, dot } from './linalg.mjs';
import { levenbergMarquardt } from './solve.mjs';
import { LINE_WIDTH, WIDTH, LENGTH } from './court.mjs';

const HALF_LINE = LINE_WIDTH / 2;

export const LINE_CENTRE_CORNERS = [
  [HALF_LINE, LENGTH - HALF_LINE, 0],
  [WIDTH - HALF_LINE, LENGTH - HALF_LINE, 0],
  [WIDTH - HALF_LINE, HALF_LINE, 0],
  [HALF_LINE, HALF_LINE, 0],
];

export function rotationFromVector(r) {
  const angle = norm(r);
  if (angle < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = scale(r, 1 / angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

export function vectorFromRotation(m) {
  const cosine = Math.min(1, Math.max(-1, (m[0][0] + m[1][1] + m[2][2] - 1) / 2));
  const angle = Math.acos(cosine);
  if (angle < 1e-9) return [0, 0, 0];
  const axis = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]];
  return scale(axis, angle / (2 * Math.sin(angle)));
}

export function makeCamera(focal, cx, cy, rotation, translation) {
  const k = [[focal, 0, cx], [0, focal, cy], [0, 0, 1]];
  const rt = rotation.map((row, i) => [...row, translation[i]]);
  const matrix = matmul(k, rt);
  const centre = scale(matvec(transpose(rotation), translation), -1);
  return { focal, cx, cy, rotation, translation, matrix, centre };
}

export function project(camera, point) {
  const m = camera.matrix;
  const w = m[2][0] * point[0] + m[2][1] * point[1] + m[2][2] * point[2] + m[2][3];
  return [
    (m[0][0] * point[0] + m[0][1] * point[1] + m[0][2] * point[2] + m[0][3]) / w,
    (m[1][0] * point[0] + m[1][1] * point[1] + m[1][2] * point[2] + m[1][3]) / w,
  ];
}

export function depth(camera, point) {
  const r = camera.rotation[2];
  return r[0] * point[0] + r[1] * point[1] + r[2] * point[2] + camera.translation[2];
}

export function ray(camera, pixel) {
  const local = [(pixel[0] - camera.cx) / camera.focal, (pixel[1] - camera.cy) / camera.focal, 1];
  const direction = matvec(transpose(camera.rotation), local);
  return { origin: camera.centre, direction: scale(direction, 1 / norm(direction)) };
}

export function homography(worldXY, pixels) {
  const rows = [];
  const rhs = [];
  worldXY.forEach(([x, y], i) => {
    const [u, v] = pixels[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  });
  const jt = transpose(rows);
  const h = solveLinear(matmul(jt, rows), matvec(jt, rhs));
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
}

export function applyHomography(h, [x, y]) {
  const w = h[2][0] * x + h[2][1] * y + h[2][2];
  return [(h[0][0] * x + h[0][1] * y + h[0][2]) / w, (h[1][0] * x + h[1][1] * y + h[1][2]) / w];
}

function focalFromHomography(h, cx, cy) {
  const g = h.map((row, i) => row.map((value, j) => value - (i < 2 ? [cx, cy][i] * h[2][j] : 0)));
  const g1 = [g[0][0], g[1][0], g[2][0]];
  const g2 = [g[0][1], g[1][1], g[2][1]];
  const a = [g1[0] * g2[0] + g1[1] * g2[1], g1[0] ** 2 + g1[1] ** 2 - g2[0] ** 2 - g2[1] ** 2];
  const b = [-g1[2] * g2[2], -(g1[2] ** 2 - g2[2] ** 2)];
  const inverseSquare = (a[0] * b[0] + a[1] * b[1]) / (a[0] ** 2 + a[1] ** 2);
  return inverseSquare > 0 ? 1 / Math.sqrt(inverseSquare) : null;
}

function poseFromHomography(h, focal, cx, cy) {
  const kInv = inverse([[focal, 0, cx], [0, focal, cy], [0, 0, 1]]);
  const m = matmul(kInv, h);
  const c1 = [m[0][0], m[1][0], m[2][0]];
  const c2 = [m[0][1], m[1][1], m[2][1]];
  const c3 = [m[0][2], m[1][2], m[2][2]];
  let lambda = 1 / norm(c1);
  if (c3[2] * lambda < 0) lambda = -lambda;
  const r1 = scale(c1, lambda);
  let r2 = scale(c2, lambda);
  r2 = sub(r2, scale(r1, dot(r1, r2)));
  r2 = scale(r2, 1 / norm(r2));
  const r3 = cross(r1, r2);
  const rotation = transpose([r1, r2, r3]);
  return { rotation, translation: scale(c3, lambda) };
}

export function cameraFromCorners(pixels, width, height, world = LINE_CENTRE_CORNERS) {
  const cx = width / 2;
  const cy = height / 2;
  const h = homography(world, pixels);
  const guess = focalFromHomography(h, cx, cy) ?? 1.2 * width;
  const pose = poseFromHomography(h, guess, cx, cy);
  const start = [guess, ...vectorFromRotation(pose.rotation), ...pose.translation];
  const build = (q) => makeCamera(q[0], cx, cy, rotationFromVector(q.slice(1, 4)), q.slice(4, 7));
  const residuals = (q) => world.flatMap((point, i) => sub(project(build(q), point), pixels[i]));
  const fit = levenbergMarquardt(residuals, start);
  const camera = build(fit.x);
  camera.fitPixels = Math.max(...fit.residuals.map(Math.abs));
  return camera;
}

export function scaleCamera(camera, factor) {
  return makeCamera(camera.focal * factor, camera.cx * factor, camera.cy * factor, camera.rotation, camera.translation);
}