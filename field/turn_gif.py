from pathlib import Path

from PIL import Image

FRAMES = Path(__file__).parent / "cache" / "turn"
OUT = Path(__file__).parent.parent / "gallery" / "turn.gif"
BACKGROUND = (24, 52, 42)
WIDTH = 720
FRAME_MS = 70
HOLD_MS = 900


def main():
    paths = sorted(FRAMES.glob("*.png"))
    frames = []
    for path in paths:
        layer = Image.open(path).convert("RGBA")
        base = Image.new("RGBA", layer.size, BACKGROUND + (255,))
        base.alpha_composite(layer)
        height = round(layer.height * WIDTH / layer.width)
        frames.append(base.convert("RGB").resize((WIDTH, height), Image.LANCZOS))
    durations = [HOLD_MS if i in (0, len(frames) // 2) else FRAME_MS for i in range(len(frames))]
    palette = frames[0].quantize(colors=128, method=Image.MEDIANCUT)
    frames = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    OUT.parent.mkdir(exist_ok=True)
    frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
    print(f"{OUT.name} {len(frames)} frames {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()