"""Generates the EXIF-bearing JPEG fixtures the colleague image tests use.

Pillow writes a real EXIF block including a GPS IFD, which is exactly the payload the pipeline must
destroy. Run from the repo root:

    python scripts/make-photo-fixtures.py

The output is committed so the tests do not depend on Python.
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, TiffImagePlugin

OUT = Path(__file__).resolve().parent.parent / "apps" / "server" / "test" / "fixtures" / "photos"
OUT.mkdir(parents=True, exist_ok=True)


def gradient(width: int, height: int) -> Image.Image:
    """A deterministic RGB pattern, so a decoder bug shows up as visible banding."""
    img = Image.new("RGB", (width, height))
    px = img.load()
    for y in range(height):
        for x in range(width):
            px[x, y] = (x * 255 // max(1, width - 1), y * 255 // max(1, height - 1), (x + y) * 255 // max(1, width + height - 2))
    return img


def make_exif() -> Image.Exif:
    exif = Image.Exif()
    exif[0x010F] = "PartyCam"                 # Make
    exif[0x0110] = "Model QX-1"               # Model
    exif[0x0132] = "2025:06:01 12:00:00"      # DateTime
    gps = {
        1: "N",                                # GPSLatitudeRef
        2: (TiffImagePlugin.IFDRational(19, 1), TiffImagePlugin.IFDRational(4, 1), TiffImagePlugin.IFDRational(30, 1)),
        3: "E",                                # GPSLongitudeRef
        4: (TiffImagePlugin.IFDRational(72, 1), TiffImagePlugin.IFDRational(52, 1), TiffImagePlugin.IFDRational(15, 1)),
    }
    exif[0x8825] = {1: gps[1], 2: gps[2], 3: gps[3], 4: gps[4]}
    return exif


def main() -> None:
    exif = make_exif()

    # A camera-shaped photo: large enough that downscaling must happen, baseline JPEG.
    big = gradient(1600, 1200)
    big.save(OUT / "with-gps.jpg", "JPEG", quality=90, exif=exif, progressive=False)

    # Small enough to pass through without resizing.
    small = gradient(200, 150)
    small.save(OUT / "small.jpg", "JPEG", quality=90, exif=exif, progressive=False)

    # A progressive JPEG, which the decoder refuses rather than mis-decodes.
    progressive = gradient(320, 240)
    progressive.save(OUT / "progressive.jpg", "JPEG", quality=85, progressive=True)

    # A PNG, to prove the type sniffer identifies it and the pipeline refuses raw PNG uploads.
    gradient(120, 90).save(OUT / "photo.png", "PNG")

    # A tiny WebP, for the same reason.
    gradient(64, 64).save(OUT / "photo.webp", "WEBP")

    print(f"wrote fixtures to {OUT}")
    for f in sorted(OUT.iterdir()):
        print(f"  {f.name}  {f.stat().st_size} bytes")


if __name__ == "__main__":
    main()
