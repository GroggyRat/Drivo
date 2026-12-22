"""Store screenshots: frames raw phone screenshots with a caption.

Put raw iPhone screenshots (1290 x 2796, taken on the review company) in raw/
as 01.png, 02.png, ... and their captions in captions.json, then run:

    python3 make-screenshots.py

Writes out/apple/NN.png (1290 x 2796, App Store 6.9-inch) and
out/play/NN.png (1080 x 1920, Google Play phone).
"""
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
FONTS = HERE.parent / "node_modules/@expo-google-fonts/ibm-plex-sans"
NAVY = (11, 31, 68)
WHITE = (255, 255, 255)
SOFT = (199, 210, 230)


def font(weight: str, size: int):
    return ImageFont.truetype(str(FONTS / weight / f"IBMPlexSans_{weight}.ttf"), size)


def wrap(draw, text, fnt, width):
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=fnt) <= width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    lines.append(line)
    return lines


def frame(shot: Image.Image, title: str, sub: str, size, top: int, title_px: int, sub_px: int):
    w, h = size
    canvas = Image.new("RGB", size, NAVY)
    draw = ImageDraw.Draw(canvas)
    tf, sf = font("600SemiBold", title_px), font("400Regular", sub_px)
    y = int(top * 0.28)
    for line in wrap(draw, title, tf, w * 0.86):
        draw.text((w / 2, y), line, font=tf, fill=WHITE, anchor="ma")
        y += int(title_px * 1.18)
    if sub:
        y += int(sub_px * 0.3)
        for line in wrap(draw, sub, sf, w * 0.82):
            draw.text((w / 2, y), line, font=sf, fill=SOFT, anchor="ma")
            y += int(sub_px * 1.3)
    # Phone screen below the caption, scaled to fit, rounded corners.
    avail_h = h - top - int(h * 0.03)
    scale = min(avail_h / shot.height, (w * 0.86) / shot.width)
    sw, sh = int(shot.width * scale), int(shot.height * scale)
    screen = shot.resize((sw, sh), Image.LANCZOS)
    mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, sw - 1, sh - 1), radius=int(sw * 0.07), fill=255)
    x = (w - sw) // 2
    canvas.paste(screen, (x, top), mask)
    return canvas


def main():
    captions = json.loads((HERE / "captions.json").read_text())
    for kind, size, top, tp, sp in [("apple", (1290, 2796), 640, 92, 50), ("play", (1080, 1920), 420, 68, 38)]:
        out = HERE / "out" / kind
        out.mkdir(parents=True, exist_ok=True)
        for name, c in captions.items():
            raw = HERE / "raw" / name
            if not raw.exists():
                print(f"skip {name}: not in raw/")
                continue
            img = frame(Image.open(raw).convert("RGB"), c["title"], c.get("sub", ""), size, top, tp, sp)
            img.save(out / name)
            print(f"{kind}/{name}")


if __name__ == "__main__":
    main()
