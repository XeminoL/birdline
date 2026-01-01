import json
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).parent
SCENE = HERE / "sample.json"
OUT = HERE.parent / "site" / "sample" / "rally.mp4"
WIDTH, LENGTH, ALLEY, NET_LINE = 6.1, 13.4, 0.46, 6.7
SHORT_SERVICE, LONG_SERVICE_DOUBLES = 1.98, 0.76
POST_HEIGHT, CENTRE_HEIGHT, NET_DEPTH, TAPE = 1.55, 1.524, 0.76, 0.075
LINE = 0.04
CELL = 0.01
FLOOR = (-4.0, 10.1, -6.5, 19.0)
SURROUND = (78, 112, 146)
COURT = (74, 118, 47)
PAINT = (236, 238, 238)
WALL_TOP = (58, 46, 40)
WALL_BOTTOM = (92, 78, 70)
NET = (35, 35, 35)
NET_ALPHA = 0.4
POST = (60, 60, 60)
POST_WIDTH = 0.04
SHUTTLE = (246, 248, 250)
SHUTTLE_RADIUS = 0.033
MIN_RADIUS = 1.6
NOISE = 1.2
BLUR = 0.6
SEED = 23
SUBPIXEL = 4


def court_lines():
    across = [0, LONG_SERVICE_DOUBLES, NET_LINE - SHORT_SERVICE, NET_LINE + SHORT_SERVICE, LENGTH - LONG_SERVICE_DOUBLES, LENGTH]
    lines = [((0, 0), (0, LENGTH)), ((WIDTH, 0), (WIDTH, LENGTH)), ((ALLEY, 0), (ALLEY, LENGTH)), ((WIDTH - ALLEY, 0), (WIDTH - ALLEY, LENGTH)),
             ((WIDTH / 2, 0), (WIDTH / 2, NET_LINE - SHORT_SERVICE)), ((WIDTH / 2, NET_LINE + SHORT_SERVICE), (WIDTH / 2, LENGTH))]
    lines += [((0, y), (WIDTH, y)) for y in across]
    return lines


def floor_texture():
    x0, x1, y0, y1 = FLOOR
    cols, rows = round((x1 - x0) / CELL), round((y1 - y0) / CELL)
    tex = np.empty((rows, cols, 3), np.uint8)
    tex[:] = SURROUND
    to_px = lambda x, y: (round((x - x0) / CELL), round((y1 - y) / CELL))
    cv2.rectangle(tex, to_px(0, LENGTH), to_px(WIDTH, 0), COURT, -1)
    half = LINE / 2
    for (ax, ay), (bx, by) in court_lines():
        inward_x = half if ax == bx and ax < WIDTH / 2 else -half if ax == bx else 0
        inward_y = half if ay == by and ay < NET_LINE else -half if ay == by else 0
        p = to_px(min(ax, bx) + inward_x - half, max(ay, by) + inward_y + half)
        q = to_px(max(ax, bx) + inward_x + half, min(ay, by) + inward_y - half)
        cv2.rectangle(tex, p, q, PAINT, -1)
    grain = np.random.default_rng(SEED).normal(0, 3, tex.shape[:2])
    return np.clip(tex + grain[..., None], 0, 255).astype(np.uint8), np.array([[CELL, 0, x0], [0, -CELL, y1], [0, 0, 1]])


def project(matrix, point):
    p = matrix @ np.append(point, 1.0)
    return p[:2] / p[2]


def background(scene):
    w, h = scene["size"]
    matrix = np.array(scene["matrix"])
    image = np.empty((h, w, 3), np.float32)
    ramp = np.linspace(0, 1, h)[:, None, None]
    image[:] = np.array(WALL_TOP) * (1 - ramp) + np.array(WALL_BOTTOM) * ramp
    tex, to_world = floor_texture()
    ground = matrix[:, [0, 1, 3]] @ to_world
    floor = cv2.warpPerspective(tex, ground, (w, h), flags=cv2.INTER_AREA)
    mask = cv2.warpPerspective(np.full(tex.shape[:2], 255, np.uint8), ground, (w, h), flags=cv2.INTER_LINEAR)[..., None] / 255.0
    return image * (1 - mask) + floor * mask, matrix


def net_layer(scene, matrix):
    w, h = scene["size"]
    xs = np.linspace(0, WIDTH, 25)
    sag = (POST_HEIGHT - CENTRE_HEIGHT) * (1 - np.abs(xs - WIDTH / 2) / (WIDTH / 2))
    top = [project(matrix, (x, NET_LINE, POST_HEIGHT - s)) for x, s in zip(xs, sag)]
    bottom = [project(matrix, (x, NET_LINE, POST_HEIGHT - s - NET_DEPTH)) for x, s in zip(xs, sag)]
    tape = [project(matrix, (x, NET_LINE, POST_HEIGHT - s - TAPE)) for x, s in zip(xs, sag)]
    scale = 1 << SUBPIXEL
    shape = lambda pts: (np.array(pts) * scale).round().astype(np.int32)
    mesh = np.zeros((h, w), np.uint8)
    cv2.fillPoly(mesh, [shape(top + bottom[::-1])], 255, cv2.LINE_AA, SUBPIXEL)
    band = np.zeros((h, w), np.uint8)
    cv2.fillPoly(band, [shape(top + tape[::-1])], 255, cv2.LINE_AA, SUBPIXEL)
    posts = np.zeros((h, w), np.uint8)
    for x in (0, WIDTH):
        a, b = project(matrix, (x, NET_LINE, 0)), project(matrix, (x, NET_LINE, POST_HEIGHT))
        depth = np.linalg.norm(np.array((x, NET_LINE, POST_HEIGHT / 2)) - np.array(scene["eye"]))
        thick = max(2, round(scene["focal"] * POST_WIDTH / depth))
        cv2.line(posts, tuple(shape([a])[0]), tuple(shape([b])[0]), 255, thick, cv2.LINE_AA, SUBPIXEL)
    return mesh / 255.0 * NET_ALPHA, band / 255.0, posts / 255.0


def paint(image, coverage, colour):
    return image * (1 - coverage[..., None]) + np.array(colour) * coverage[..., None]


def shuttle_cover(scene, shots, behind):
    w, h = scene["size"]
    cover = np.zeros((h, w), np.float32)
    picked = [s for s in shots if s["behindNet"] == behind]
    scale = 1 << SUBPIXEL
    for s in picked:
        layer = np.zeros((h, w), np.uint8)
        radius = max(MIN_RADIUS, scene["focal"] * SHUTTLE_RADIUS / s["depth"])
        centre = tuple(int(round(v * scale)) for v in s["pixel"])
        cv2.circle(layer, centre, int(round(radius * scale)), 255, -1, cv2.LINE_AA, SUBPIXEL)
        cover += layer / 255.0 / len(shots)
    return np.clip(cover, 0, 1)


def main():
    scene = json.loads(SCENE.read_text())
    w, h = scene["size"]
    base, matrix = background(scene)
    mesh, band, posts = net_layer(scene, matrix)
    rng = np.random.default_rng(SEED)
    OUT.parent.mkdir(exist_ok=True)
    writer = cv2.VideoWriter(str(OUT), cv2.VideoWriter_fourcc(*"avc1"), scene["fps"], (w, h))
    if not writer.isOpened():
        raise SystemExit("no H.264 encoder")
    for shots in scene["frames"]:
        frame = paint(base, shuttle_cover(scene, shots, True), SHUTTLE)
        frame = paint(frame, mesh, NET)
        frame = paint(frame, band, PAINT)
        frame = paint(frame, posts, POST)
        frame = paint(frame, shuttle_cover(scene, shots, False), SHUTTLE)
        frame = cv2.GaussianBlur(frame, (0, 0), BLUR) + rng.normal(0, NOISE, frame.shape)
        writer.write(np.clip(frame, 0, 255).astype(np.uint8))
    writer.release()
    print(f"{OUT.name} {len(scene['frames'])} frames {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()