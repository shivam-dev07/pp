"""Generates the PWA icon set from the design-system brand colours.

Run: python scripts/make-icons.py
Writes apps/web/public/icons/*.png. Colours mirror packages/ui/src/tokens.css (brand #4f2bff,
accent #ff3d7f); this script is the single generator so the icons never drift from the tokens.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

BRAND = (79, 43, 255)
ACCENT = (255, 61, 127)
INK = (11, 11, 18)
OUT = Path(__file__).resolve().parents[1] / "apps" / "web" / "public" / "icons"


def rounded_square(size: int, radius_ratio: float) -> Image.Image:
    """Opaque brand tile with a rounded corner (radius 0 for the maskable variant)."""
    img = Image.new("RGB", (size, size), BRAND)
    if radius_ratio <= 0:
        return img
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size - 1, size - 1), radius=int(size * radius_ratio), fill=255
    )
    out = Image.new("RGB", (size, size), INK)
    out.paste(img, (0, 0), mask)
    return out


def draw_mark(size: int, pad_ratio: float) -> Image.Image:
    """The app mark: a speech-bubble tile with two playful dots (game + conversation)."""
    img = rounded_square(size, 0.22)
    draw = ImageDraw.Draw(img)
    pad = int(size * pad_ratio)
    body = (pad, pad, size - pad, size - pad)
    radius = int((size - 2 * pad) * 0.26)
    draw.rounded_rectangle(body, radius=radius, fill=(255, 255, 255))

    # Tail of the speech bubble.
    w = size - 2 * pad
    draw.polygon(
        [
            (pad + int(w * 0.28), pad + int(w * 0.72)),
            (pad + int(w * 0.20), pad + int(w * 1.02)),
            (pad + int(w * 0.50), pad + int(w * 0.74)),
        ],
        fill=(255, 255, 255),
    )

    r = int(w * 0.13)
    cy = pad + int(w * 0.44)
    for cx, colour in ((pad + int(w * 0.32), BRAND), (pad + int(w * 0.68), ACCENT)):
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=colour)
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    draw_mark(192, 0.17).save(OUT / "icon-192.png", optimize=True)
    draw_mark(512, 0.17).save(OUT / "icon-512.png", optimize=True)
    # Maskable: mark kept inside the 80% safe zone so Android can crop to any shape.
    draw_mark(512, 0.26).save(OUT / "maskable-512.png", optimize=True)
    # iOS home-screen icon (Apple ignores the manifest and wants 180x180, opaque).
    draw_mark(180, 0.17).save(OUT / "apple-touch-icon.png", optimize=True)
    for f in sorted(OUT.iterdir()):
        print(f"{f.name}: {f.stat().st_size} bytes")


if __name__ == "__main__":
    main()
