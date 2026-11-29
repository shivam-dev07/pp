import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  decodeJpeg,
  downscale,
  encodeJpeg,
  IMAGE_LIMITS,
  ImageError,
  processImage,
  readJpegInfo,
  readPngSize,
  readJpegSegments,
  sniffImageType,
  type DecodedImage,
} from '../src/colleague/image.js';

/**
 * Photo pipeline tests (P8).
 *
 * The fixtures in `test/fixtures/photos` are real files: `with-gps.jpg` carries a genuine EXIF block
 * with GPS latitude/longitude written by `scripts/make-photo-fixtures.py`. The central assertion is
 * not "we handled the error" but "the location is gone" — checked against the output bytes, not just
 * against our own parser, so a regression in either direction is caught.
 */

const dir = join(process.cwd(), 'test', 'fixtures', 'photos');
const fixture = (name: string): Buffer => readFileSync(join(dir, name));

function expectImageError(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ImageError);
    expect((error as ImageError).code).toBe(code);
    return;
  }
  throw new Error(`expected ImageError ${code}`);
}

/* ------------------------------------------------------------------ sniffing */

describe('sniffImageType', () => {
  it('identifies a JPEG', () => {
    expect(sniffImageType(fixture('small.jpg'))).toBe('jpeg');
  });

  it('identifies a PNG', () => {
    expect(sniffImageType(fixture('photo.png'))).toBe('png');
  });

  it('identifies a WebP', () => {
    expect(sniffImageType(fixture('photo.webp'))).toBe('webp');
  });

  it('refuses a file that only claims to be an image', () => {
    // A named `.jpg` whose contents are a script. Extension and Content-Type are both attacker
    // controlled, so the magic bytes are the only input this trusts.
    const fake = Buffer.from('<script>alert(1)</script>', 'utf8');
    expect(sniffImageType(fake)).toBeNull();
  });

  it('refuses a truncated buffer', () => {
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('refuses a PDF header', () => {
    expect(sniffImageType(Buffer.from('%PDF-1.7\n%âãÏÓ\n', 'latin1'))).toBeNull();
  });
});

/* ------------------------------------------------------------------ header parsing */

describe('readJpegInfo', () => {
  it('reads the dimensions of a baseline JPEG', () => {
    const info = readJpegInfo(fixture('small.jpg'));
    expect(info.width).toBe(200);
    expect(info.height).toBe(150);
    expect(info.progressive).toBe(false);
    expect(info.components).toBe(3);
  });

  it('flags the EXIF block in the camera fixture', () => {
    const info = readJpegInfo(fixture('with-gps.jpg'));
    expect(info.hasExif).toBe(true);
    expect(info.hasMetadata).toBe(true);
    expect(info.width).toBe(1600);
    expect(info.height).toBe(1200);
  });

  it('detects a progressive JPEG', () => {
    expect(readJpegInfo(fixture('progressive.jpg')).progressive).toBe(true);
  });

  it('rejects a non-JPEG', () => {
    expectImageError(() => readJpegInfo(fixture('photo.png')), 'CORRUPT');
  });

  it('rejects an empty buffer', () => {
    expectImageError(() => readJpegInfo(Buffer.alloc(0)), 'CORRUPT');
  });

  it('rejects a truncated file', () => {
    const full = fixture('small.jpg');
    expectImageError(() => readJpegInfo(full.subarray(0, 40)), 'CORRUPT');
  });
});

describe('readJpegSegments', () => {
  it('stops at the scan and lists what came before', () => {
    const segments = readJpegSegments(fixture('small.jpg'));
    expect(segments.length).toBeGreaterThan(0);
    // The last segment before the scan data is SOS.
    expect(segments.some((s) => s.marker === 0xda)).toBe(true);
    expect(segments.some((s) => s.marker === 0xe1)).toBe(true);
  });

  it('rejects a bad marker', () => {
    const broken = Buffer.from([0xff, 0xd8, 0x12, 0x34, 0x56]);
    expectImageError(() => readJpegSegments(broken), 'CORRUPT');
  });

  it('rejects a segment length below two', () => {
    const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00]);
    expectImageError(() => readJpegSegments(broken), 'CORRUPT');
  });
});

/* ------------------------------------------------------------------ PNG */

describe('readPngSize', () => {
  it('reads the dimensions from the header', () => {
    expect(readPngSize(fixture('photo.png'))).toEqual({ width: 120, height: 90 });
  });

  it('rejects a truncated PNG', () => {
    expectImageError(() => readPngSize(Buffer.alloc(10)), 'CORRUPT');
  });

  it('rejects a PNG with no IHDR chunk', () => {
    const bad = Buffer.alloc(40);
    bad.write('notIHDR', 12, 'ascii');
    expectImageError(() => readPngSize(bad), 'CORRUPT');
  });
});

/* ------------------------------------------------------------------ decoding */

describe('decodeJpeg', () => {
  it('decodes to the true dimensions', () => {
    const decoded = decodeJpeg(fixture('small.jpg'));
    expect(decoded.width).toBe(200);
    expect(decoded.height).toBe(150);
    expect(decoded.pixels.length).toBe(200 * 150 * 3);
  });

  it('reconstructs the gradient rather than a flat frame', () => {
    // The fixture is a smooth left-to-right / top-to-bottom gradient. A decoder that only handled DC
    // coefficients would produce flat 8x8 blocks and this would fail.
    const decoded = decodeJpeg(fixture('small.jpg'));
    const px = (x: number, y: number) => {
      const o = (y * decoded.width + x) * 3;
      return [decoded.pixels[o] ?? 0, decoded.pixels[o + 1] ?? 0, decoded.pixels[o + 2] ?? 0];
    };
    const topLeft = px(2, 2);
    const topRight = px(decoded.width - 3, 2);
    const bottomLeft = px(2, decoded.height - 3);
    // Red rises left-to-right, green rises top-to-bottom.
    expect(topRight[0] ?? 0).toBeGreaterThan((topLeft[0] ?? 0) + 40);
    expect(bottomLeft[1] ?? 0).toBeGreaterThan((topLeft[1] ?? 0) + 40);
  });

  it('refuses a progressive JPEG instead of mis-decoding it', () => {
    expectImageError(() => decodeJpeg(fixture('progressive.jpg')), 'PROGRESSIVE_UNSUPPORTED');
  });

  it('refuses a corrupt JPEG', () => {
    const broken = Buffer.from(fixture('small.jpg'));
    broken.fill(0x00, 200, 260);
    expect(() => decodeJpeg(broken)).toThrow(ImageError);
  });
});

/* ------------------------------------------------------------------ resizing */

describe('downscale', () => {
  const solid = (w: number, h: number, rgb: [number, number, number]): DecodedImage => {
    const pixels = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 3] = rgb[0];
      pixels[i * 3 + 1] = rgb[1];
      pixels[i * 3 + 2] = rgb[2];
    }
    return { width: w, height: h, pixels };
  };

  it('leaves an image that is already small enough alone', () => {
    const img = solid(100, 80, [10, 20, 30]);
    expect(downscale(img, 1024)).toBe(img);
  });

  it('fits the longest edge and preserves the aspect ratio', () => {
    const out = downscale(solid(1600, 1200, [10, 20, 30]), 1024);
    expect(out.width).toBe(1024);
    expect(out.height).toBe(768);
  });

  it('handles a portrait image', () => {
    const out = downscale(solid(900, 1800, [10, 20, 30]), 900);
    expect(out.height).toBe(900);
    expect(out.width).toBe(450);
  });

  it('keeps the colour of a solid image', () => {
    const out = downscale(solid(400, 400, [12, 200, 99]), 100);
    const o = 0;
    expect(out.pixels[o]).toBe(12);
    expect(out.pixels[o + 1]).toBe(200);
    expect(out.pixels[o + 2]).toBe(99);
  });

  it('never produces a zero dimension', () => {
    const out = downscale(solid(4000, 2, [0, 0, 0]), 1024);
    expect(out.height).toBeGreaterThanOrEqual(1);
  });
});

/* ------------------------------------------------------------------ encoding */

describe('encodeJpeg', () => {
  it('round-trips a solid colour within JPEG tolerance', () => {
    const pixels = new Uint8Array(32 * 32 * 3);
    pixels.fill(120);
    const encoded = encodeJpeg({ width: 32, height: 32, pixels });
    const decoded = decodeJpeg(encoded);
    expect(decoded.width).toBe(32);
    expect(decoded.height).toBe(32);
    // Every channel of a mid-grey block should come back near 120.
    const mid = (16 * 32 + 16) * 3;
    for (let c = 0; c < 3; c++) {
      expect(Math.abs((decoded.pixels[mid + c] ?? 0) - 120)).toBeLessThan(12);
    }
  });

  it('writes no metadata segments at all', () => {
    const pixels = new Uint8Array(16 * 16 * 3);
    const encoded = encodeJpeg({ width: 16, height: 16, pixels });
    const info = readJpegInfo(encoded);
    expect(info.hasMetadata).toBe(false);
    expect(info.hasExif).toBe(false);
  });

  it('produces a smaller file at a lower quality', () => {
    const decoded = decodeJpeg(fixture('small.jpg'));
    const high = encodeJpeg(decoded, 95);
    const low = encodeJpeg(decoded, 20);
    expect(low.length).toBeLessThan(high.length);
  });
});

/* ------------------------------------------------------------------ the pipeline */

describe('processImage', () => {
  it('downscales a camera photo to the target edge', () => {
    const out = processImage(fixture('with-gps.jpg'));
    expect(out.width).toBe(IMAGE_LIMITS.targetMaxEdge);
    expect(out.height).toBe(768);
    expect(out.contentType).toBe('image/jpeg');
  });

  it('does not upscale a small photo', () => {
    const out = processImage(fixture('small.jpg'));
    expect(out.width).toBe(200);
    expect(out.height).toBe(150);
  });

  it('strips the EXIF block entirely', () => {
    const before = readJpegInfo(fixture('with-gps.jpg'));
    expect(before.hasExif).toBe(true);

    const out = processImage(fixture('with-gps.jpg'));
    const after = readJpegInfo(out.bytes);
    expect(after.hasExif).toBe(false);
    expect(after.hasMetadata).toBe(false);
  });

  it('removes the GPS coordinates and camera model from the bytes', () => {
    // Two independent checks: there is no APPn segment (structural) and none of the identifying
    // strings survive anywhere in the file (literal). The second catches a payload moved into a
    // comment or a trailing segment.
    const out = processImage(fixture('with-gps.jpg'));
    const asText = out.bytes.toString('latin1');
    expect(asText.includes('Exif')).toBe(false);
    expect(asText.includes('PartyCam')).toBe(false);
    expect(asText.includes('Model QX-1')).toBe(false);
    expect(asText.includes('GPS')).toBe(false);
  });

  it('produces a file well under the original', () => {
    const input = fixture('with-gps.jpg');
    const out = processImage(input);
    expect(out.bytes.length).toBeLessThan(input.length);
  });

  it('rejects an empty upload', () => {
    expectImageError(() => processImage(Buffer.alloc(0)), 'EMPTY');
  });

  it('rejects an oversized upload before decoding it', () => {
    // One byte over the limit; the header is still a valid JPEG so the size check must come first.
    const big = Buffer.alloc(IMAGE_LIMITS.maxBytes + 1);
    big[0] = 0xff;
    big[1] = 0xd8;
    big[2] = 0xff;
    expectImageError(() => processImage(big), 'TOO_LARGE');
  });

  it('rejects a non-image disguised as a photo', () => {
    expectImageError(
      () => processImage(Buffer.from('GIF89a not an image we want')),
      'UNSUPPORTED_TYPE',
    );
  });

  it('rejects a raw PNG rather than storing it unprocessed', () => {
    expectImageError(() => processImage(fixture('photo.png')), 'UNSUPPORTED_TYPE');
  });

  it('rejects a raw WebP rather than storing it unprocessed', () => {
    expectImageError(() => processImage(fixture('photo.webp')), 'UNSUPPORTED_TYPE');
  });

  it('rejects a progressive JPEG with an actionable message', () => {
    try {
      processImage(fixture('progressive.jpg'));
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ImageError);
      expect((error as ImageError).message).toMatch(/re-save/iu);
    }
  });

  it('rejects a truncated JPEG', () => {
    const truncated = fixture('small.jpg').subarray(0, 300);
    expect(() => processImage(truncated)).toThrow(ImageError);
  });

  it('is deterministic for the same input', () => {
    const a = processImage(fixture('small.jpg'));
    const b = processImage(fixture('small.jpg'));
    expect(a.bytes.equals(b.bytes)).toBe(true);
  });
});
