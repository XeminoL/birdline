import { lines, netTop, WIDTH, LENGTH, NET_LINE, NET_POST_HEIGHT } from '../physics/court.mjs';
import { symmetricEigen2 } from '../physics/linalg.mjs';

const TARGET = [WIDTH / 2, NET_LINE, 1];
const NET_DEPTH = 0.76;
const FOV_SCALE = 1.1;
const ELLIPSE_SIGMAS = 2;
const RING_FILL_ALPHA = 0.22;
const COLORS = {
  floor: '#2f6f55',
  surround: '#22493a',
  line: '#f3efe4',
  net: 'rgba(243, 239, 228, 0.28)',
  post: '#d9d3c3',
  seen: '#f2b134',
  unseen: '#f2b134',
  old: 'rgba(242, 177, 52, 0.35)',
  in: '#9ad17a',
  out: '#e0583c',
  close: '#f2d36b',
};

export class CourtView {
  constructor(canvas) {
    this.canvas = canvas;
    this.azimuth = -0.35;
    this.elevation = 0.42;
    this.distance = 19;
    this.scene = null;
    this.attach();
  }

  attach() {
    let last = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      last = [e.clientX, e.clientY];
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      this.azimuth -= (e.clientX - last[0]) * 0.008;
      this.elevation = Math.min(1.45, Math.max(0.05, this.elevation + (e.clientY - last[1]) * 0.006));
      last = [e.clientX, e.clientY];
      this.draw();
    });
    this.canvas.addEventListener('pointerup', () => (last = null));
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = Math.min(40, Math.max(6, this.distance * Math.exp(e.deltaY * 0.001)));
      this.draw();
    }, { passive: false });
  }

  show(scene) {
    this.scene = scene;
    this.draw();
  }

  projector() {
    const { width, height } = this.canvas;
    const eye = [
      TARGET[0] + this.distance * Math.cos(this.elevation) * Math.sin(this.azimuth),
      TARGET[1] - this.distance * Math.cos(this.elevation) * Math.cos(this.azimuth),
      TARGET[2] + this.distance * Math.sin(this.elevation),
    ];
    const forward = TARGET.map((v, i) => v - eye[i]);
    const fl = Math.hypot(...forward);
    const f = forward.map((v) => v / fl);
    const right = [f[1], -f[0], 0].map((v) => v / Math.hypot(f[0], f[1]));
    const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const focal = FOV_SCALE * Math.min(width, height);
    return (p) => {
      const d = p.map((v, i) => v - eye[i]);
      const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
      if (z <= 0.1) return null;
      return [width / 2 + (focal * (d[0] * right[0] + d[1] * right[1] + d[2] * right[2])) / z, height / 2 - (focal * (d[0] * up[0] + d[1] * up[1] + d[2] * up[2])) / z];
    };
  }

  polyline(context, project, points, color, widthPx, dash = []) {
    context.strokeStyle = color;
    context.lineWidth = widthPx;
    context.setLineDash(dash);
    context.beginPath();
    let open = false;
    for (const p of points) {
      const q = project(p);
      if (!q) {
        open = false;
        continue;
      }
      if (open) context.lineTo(q[0], q[1]);
      else context.moveTo(q[0], q[1]);
      open = true;
    }
    context.stroke();
    context.setLineDash([]);
  }

  fill(context, project, points, color) {
    const q = points.map(project);
    if (q.some((p) => !p)) return;
    context.fillStyle = color;
    context.beginPath();
    q.forEach((p, i) => (i ? context.lineTo(p[0], p[1]) : context.moveTo(p[0], p[1])));
    context.closePath();
    context.fill();
  }

  draw() {
    const context = this.canvas.getContext('2d');
    const { width, height } = this.canvas;
    context.clearRect(0, 0, width, height);
    const project = this.projector();
    this.fill(context, project, [[-2, -2.5, 0], [WIDTH + 2, -2.5, 0], [WIDTH + 2, LENGTH + 2.5, 0], [-2, LENGTH + 2.5, 0]], COLORS.surround);
    this.fill(context, project, [[0, 0, 0], [WIDTH, 0, 0], [WIDTH, LENGTH, 0], [0, LENGTH, 0]], COLORS.floor);
    for (const segment of lines()) this.polyline(context, project, segment, COLORS.line, 1.5);
    const top = netTop();
    this.fill(context, project, [...top, ...top.map(([x, y, z]) => [x, y, z - NET_DEPTH]).reverse()], COLORS.net);
    this.polyline(context, project, top, COLORS.line, 2);
    for (const x of [0, WIDTH]) this.polyline(context, project, [[x, NET_LINE, 0], [x, NET_LINE, NET_POST_HEIGHT]], COLORS.post, 3);
    if (!this.scene) return;
    const { flights, finish } = this.scene;
    flights.forEach((flight, i) => {
      const isLast = i === flights.length - 1;
      this.polyline(context, project, flight.seen, isLast ? COLORS.seen : COLORS.old, isLast ? 3 : 2);
    });
    if (!finish) return;
    this.polyline(context, project, finish.unseen, COLORS.unseen, 3, [6, 5]);
    const color = finish.verdict.word === 'IN' ? COLORS.in : finish.verdict.word === 'OUT' ? COLORS.out : COLORS.close;
    const shape = symmetricEigen2(finish.covariance);
    const ring = Array.from({ length: 49 }, (_, k) => {
      const a = (2 * Math.PI * k) / 48;
      const u = ELLIPSE_SIGMAS * Math.sqrt(shape.major) * Math.cos(a);
      const v = ELLIPSE_SIGMAS * Math.sqrt(shape.minor) * Math.sin(a);
      return [finish.point[0] + u * Math.cos(shape.angle) - v * Math.sin(shape.angle), finish.point[1] + u * Math.sin(shape.angle) + v * Math.cos(shape.angle), 0.005];
    });
    context.globalAlpha = RING_FILL_ALPHA;
    this.fill(context, project, ring, color);
    context.globalAlpha = 1;
    this.polyline(context, project, ring, color, 2);
    const centre = project([finish.point[0], finish.point[1], 0]);
    if (centre) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(centre[0], centre[1], 4, 0, 2 * Math.PI);
      context.fill();
    }
  }
}