import gzip
import json
import sys
import urllib.request
from pathlib import Path

import cv2
import numpy as np

SOURCE = 'https://huggingface.co/datasets/linfeng302/RacketVision/resolve/main/badminton'
HERE = Path(__file__).parent
CACHE = HERE / 'cache'
WORK_SIZE = (960, 540)
WHITE_EVERY = 10


def fetch(url, target):
    if target.exists():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=120) as response:
        target.write_bytes(response.read())


def whiteness(image):
    pixels = image.astype(np.float32)
    low, high = pixels.min(axis=2), pixels.max(axis=2)
    return np.clip(low - 0.5 * (high - low), 0, 255).astype(np.uint8)


def prepare(clip):
    folder = CACHE / clip['clip']
    name = clip['clip']
    fetch(f'{SOURCE}/videos/{name}_000.mp4', folder / 'video.mp4')
    fetch(f'{SOURCE}/interp_ball/{name}/000/results.csv', folder / 'dense.csv')
    fetch(f'{SOURCE}/all/{name}/csv/000_ball.csv', folder / 'labels.csv')
    if (folder / 'meta.json').exists():
        return
    capture = cv2.VideoCapture(str(folder / 'video.mp4'))
    fps = capture.get(cv2.CAP_PROP_FPS)
    frames = []
    while True:
        ok, image = capture.read()
        if not ok:
            break
        frames.append(image)
    reference = min(clip['frame'], len(frames) - 1)
    white_frames = sorted(set(range(reference % WHITE_EVERY, len(frames), WHITE_EVERY)) | {reference})
    gray = np.stack([cv2.cvtColor(cv2.resize(f, WORK_SIZE, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY) for f in frames])
    white = np.stack([whiteness(frames[k]) for k in white_frames])
    with gzip.open(folder / 'gray.gz', 'wb', compresslevel=3) as handle:
        handle.write(gray.tobytes())
    with gzip.open(folder / 'white.gz', 'wb', compresslevel=3) as handle:
        handle.write(white.tobytes())
    height, width = frames[0].shape[:2]
    meta = {'fps': fps, 'frames': len(frames), 'width': width, 'height': height,
            'workWidth': WORK_SIZE[0], 'workHeight': WORK_SIZE[1], 'reference': reference, 'whiteFrames': white_frames}
    (folder / 'meta.json').write_text(json.dumps(meta))


def main():
    clips = json.loads((HERE / 'clips.json').read_text())
    chosen = [c for c in clips if len(sys.argv) < 2 or c['clip'] in sys.argv[1:]]
    for clip in chosen:
        prepare(clip)
        print(f"{clip['clip']:<10} ready")


if __name__ == '__main__':
    main()