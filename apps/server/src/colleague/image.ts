/**
 * Photo processing for Guess the Colleague (P8).
 *
 * This is the part of the feature most likely to hurt someone, so it is written defensively:
 *
 *  - **Type is decided by magic bytes, never by the filename or the declared `Content-Type`.** Both
 *    are attacker-controlled, and a `.png` that is really a script must not be stored.
 *  - **Every JPEG is re-encoded from its decoded pixels rather than copied.** That is what removes
 *    EXIF, GPS, XMP and any other APPn payload, including a thumbnail that shows something the
 *    submitter did not intend to share. Stripping only the GPS tag would leave the rest.
 *  - **Output is a fresh, minimal JPEG** with no metadata segments at all.
 *
 * There is no `sharp`/`jimp` in this environment, so the JPEG path is a small, well-tested codec:
 * a baseline (SOF0) decoder plus an encoder. Progressive JPEGs (SOF2) are rejected rather than
 * mis-decoded; the submit form converts them client-side.
 */

/* ------------------------------------------------------------------ errors */

export type ImageErrorCode =
  | 'UNSUPPORTED_TYPE'
  | 'TOO_LARGE'
  | 'DIMENSIONS_TOO_LARGE'
  | 'CORRUPT'
  | 'PROGRESSIVE_UNSUPPORTED'
  | 'EMPTY';

export class ImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.name = 'ImageError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ limits */

export const IMAGE_LIMITS = {
  /** 8 MiB. A phone photo straight from the camera is typically 3–6 MiB. */
  maxBytes: 8 * 1024 * 1024,
  /** Refuse to allocate for anything absurd before decoding starts. */
  maxPixels: 30_000_000,
  maxWidth: 10_000,
  maxHeight: 10_000,
  /** The longest edge we keep. Photos are shown on a projector, not in print. */
  targetMaxEdge: 1_024,
  /** JPEG quality for the re-encode. */
  quality: 82,
} as const;

/* ------------------------------------------------------------------ sniffing */

export type ImageType = 'jpeg' | 'png' | 'webp';

/** Identifies an image by its magic bytes; `null` means "not an image we accept". */
export function sniffImageType(buf: Buffer): ImageType | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => buf[i] === b)) return 'png';
  // WebP: "RIFF" .... "WEBP"
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

/* ------------------------------------------------------------------ JPEG parse */

type Segment = {
  marker: number;
  /** Offset of the marker byte. */
  start: number;
  /** Offset just past the segment (including its length field). */
  end: number;
  /** Payload offset/length for segments that carry one. */
  dataStart: number;
  dataLength: number;
};

/** Walks the segment list up to the start of scan. Tolerates padding and thumbnails. */
export function readJpegSegments(buf: Buffer): Segment[] {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new ImageError('CORRUPT', 'Not a JPEG.');
  }
  const segments: Segment[] = [];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new ImageError('CORRUPT', 'Bad JPEG marker.');
    // Skip fill bytes.
    while (buf[i] === 0xff && i < buf.length) i++;
    const marker = buf[i];
    if (marker === undefined) throw new ImageError('CORRUPT', 'Truncated JPEG.');
    i++;
    // Standalone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push({ marker, start: i - 2, end: i, dataStart: i, dataLength: 0 });
      continue;
    }
    if (marker === 0x00 || marker === 0xd9) break;
    if (i + 1 >= buf.length) throw new ImageError('CORRUPT', 'Truncated JPEG.');
    const length = buf.readUInt16BE(i);
    if (length < 2) throw new ImageError('CORRUPT', 'Bad JPEG segment length.');
    const dataStart = i + 2;
    const end = i + length;
    if (end > buf.length) throw new ImageError('CORRUPT', 'Truncated JPEG segment.');
    segments.push({ marker, start: i - 2, end, dataStart, dataLength: length - 2 });
    i = end;
    // The scan data follows SOS; we stop here because metadata only precedes it.
    if (marker === 0xda) break;
  }
  return segments;
}

export type JpegInfo = {
  width: number;
  height: number;
  components: number;
  progressive: boolean;
  /** True when the file carries any APPn segment at all. */
  hasMetadata: boolean;
  /** True when an EXIF (APP1 "Exif") segment is present. */
  hasExif: boolean;
};

/** Reads the header without decoding pixels — cheap, and enough to reject a bad file early. */
export function readJpegInfo(buf: Buffer): JpegInfo {
  const segments = readJpegSegments(buf);
  const sof = segments.find(
    (s) =>
      s.marker >= 0xc0 &&
      s.marker <= 0xcf &&
      s.marker !== 0xc4 &&
      s.marker !== 0xc8 &&
      s.marker !== 0xcc,
  );
  if (!sof) throw new ImageError('CORRUPT', 'JPEG has no frame header.');
  if (sof.dataLength < 6) throw new ImageError('CORRUPT', 'JPEG frame header is truncated.');
  const height = buf.readUInt16BE(sof.dataStart + 1);
  const width = buf.readUInt16BE(sof.dataStart + 3);
  const components = buf[sof.dataStart + 5] ?? 0;
  const exif = segments.some(
    (s) => s.marker === 0xe1 && buf.toString('ascii', s.dataStart, s.dataStart + 4) === 'Exif',
  );
  return {
    width,
    height,
    components,
    progressive: sof.marker === 0xc2,
    hasMetadata: segments.some((s) => s.marker >= 0xe0 && s.marker <= 0xef),
    hasExif: exif,
  };
}

/* ------------------------------------------------------------------ decoding */

export type DecodedImage = {
  width: number;
  height: number;
  /** RGB triples, row-major. */
  pixels: Uint8Array;
};

type HuffmanTable = { codes: Map<number, { length: number; value: number }>; maxLength: number };

type Component = {
  id: number;
  h: number;
  v: number;
  quantId: number;
  dcTable: number;
  acTable: number;
  pred: number;
  blocksPerLine: number;
  blocksPerColumn: number;
  /** Samples at component resolution. */
  samples: Int16Array;
  stride: number;
};

/** Builds a Huffman lookup: key is `(length << 16) | code`. */
function buildTable(counts: Uint8Array, values: Uint8Array): HuffmanTable {
  const codes = new Map<number, { length: number; value: number }>();
  let code = 0;
  let k = 0;
  let maxLength = 0;
  for (let length = 1; length <= 16; length++) {
    const count = counts[length - 1] ?? 0;
    for (let j = 0; j < count; j++) {
      codes.set((length << 16) | code, { length, value: values[k++] ?? 0 });
      code++;
    }
    if (count > 0) maxLength = length;
    code <<= 1;
  }
  return { codes, maxLength };
}

/**
 * Entropy-coded segment reader with byte stuffing (FF 00) and restart handling.
 *
 * Scanning stops at any marker other than a restart or stuffing byte, which is how a scan ends.
 */
class BitReader {
  private pos: number;
  private readonly buf: Buffer;
  private bitBuf = 0;
  private bitCount = 0;
  done = false;

  constructor(buf: Buffer, start: number) {
    this.buf = buf;
    this.pos = start;
  }

  private refill(): boolean {
    while (this.bitCount <= 24) {
      if (this.pos >= this.buf.length) {
        this.done = true;
        return this.bitCount > 0;
      }
      const byte = this.buf[this.pos] ?? 0;
      if (byte === 0xff) {
        const next = this.buf[this.pos + 1];
        if (next === 0x00) {
          this.pos += 2;
        } else {
          // A real marker: end of scan data.
          this.done = true;
          return this.bitCount > 0;
        }
      } else {
        this.pos++;
      }
      this.bitBuf = (this.bitBuf << 8) | byte;
      this.bitCount += 8;
    }
    return true;
  }

  readBit(): number {
    if (this.bitCount === 0 && !this.refill()) return 0;
    this.bitCount--;
    return (this.bitBuf >> this.bitCount) & 1;
  }

  readBits(n: number): number {
    let value = 0;
    for (let i = 0; i < n; i++) value = (value << 1) | this.readBit();
    return value;
  }

  decode(table: HuffmanTable): number {
    let code = 0;
    for (let length = 1; length <= table.maxLength; length++) {
      code = (code << 1) | this.readBit();
      const found = table.codes.get((length << 16) | code);
      if (found) return found.value;
    }
    throw new ImageError('CORRUPT', 'Bad Huffman code.');
  }

  /** Restart markers: resynchronise to just after the RSTn marker. */
  consumeRestart() {
    // Discard buffered bits — they are padding.
    this.bitCount = 0;
    this.bitBuf = 0;
    while (this.pos + 1 < this.buf.length) {
      if (this.buf[this.pos] === 0xff) {
        const next = this.buf[this.pos + 1] ?? 0;
        if (next >= 0xd0 && next <= 0xd7) {
          this.pos += 2;
          return;
        }
        if (next === 0x00) {
          this.pos += 2;
          continue;
        }
      }
      this.pos++;
    }
  }
}

function extend(value: number, bits: number): number {
  if (bits === 0) return 0;
  return value < 1 << (bits - 1) ? value - (1 << bits) + 1 : value;
}

const ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

/** Inverse DCT of one block, writing 8x8 samples into `out` at `offset`. */
function idctBlock(
  coef: Int32Array,
  quant: Int32Array,
  out: Int16Array,
  stride: number,
  offset: number,
): void {
  // Dequantise into a working buffer, in zigzag order mapped to natural order.
  const block = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    const idx = ZIGZAG[i] ?? 0;
    block[idx] = (coef[i] ?? 0) * (quant[i] ?? 1);
  }
  // Fast path: only the DC term.
  let onlyDc = true;
  for (let i = 1; i < 64; i++) {
    if (block[i] !== undefined && block[i] !== 0) {
      onlyDc = false;
      break;
    }
  }
  if (onlyDc) {
    const dc = (block[0] ?? 0) / 8 + 128;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) out[offset + y * stride + x] = Math.round(dc);
    }
    return;
  }

  // Separable 2-D IDCT using precomputed cosine tables.
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          sum +=
            ((u === 0 ? Math.SQRT1_2 : 1) *
              (v === 0 ? Math.SQRT1_2 : 1) *
              (block[v * 8 + u] ?? 0) *
              (COS[(x * 8 + u) & 63] ?? 0) *
              (COS[(y * 8 + v) & 63] ?? 0)) /
            4;
        }
      }
      out[offset + y * stride + x] = Math.round(sum + 128);
    }
  }
}

/** cos[(x*8+u)] = cos((2x+1)uπ/16) */
const COS = (() => {
  const t = new Float64Array(64);
  for (let x = 0; x < 8; x++) {
    for (let u = 0; u < 8; u++) {
      t[x * 8 + u] = Math.cos(((2 * x + 1) * u * Math.PI) / 16);
    }
  }
  return t;
})();

/** Decodes a baseline JPEG to RGB. Progressive images are rejected explicitly. */
export function decodeJpeg(buf: Buffer): DecodedImage {
  const info = readJpegInfo(buf);
  if (info.progressive) {
    throw new ImageError(
      'PROGRESSIVE_UNSUPPORTED',
      'Progressive JPEGs are not supported. Please re-save the photo as a standard JPEG.',
    );
  }
  if (info.width <= 0 || info.height <= 0) throw new ImageError('CORRUPT', 'Empty image.');
  if (info.width * info.height > IMAGE_LIMITS.maxPixels) {
    throw new ImageError('DIMENSIONS_TOO_LARGE', 'That image is too large.');
  }

  const segments = readJpegSegments(buf);
  const quantTables: Int32Array[] = [];
  const dcTables: HuffmanTable[] = [];
  const acTables: HuffmanTable[] = [];
  const components: Component[] = [];
  let maxH = 1;
  let maxV = 1;
  let restartInterval = 0;
  let scanStart = -1;

  for (const seg of segments) {
    const p = seg.dataStart;
    if (seg.marker === 0xdb) {
      let i = 0;
      while (i < seg.dataLength) {
        const pq = buf[p + i] ?? 0;
        const tq = pq & 0x0f;
        const precision = pq >> 4;
        i++;
        const table = new Int32Array(64);
        for (let k = 0; k < 64; k++) {
          if (precision === 0) {
            table[k] = buf[p + i] ?? 1;
            i += 1;
          } else {
            table[k] = buf.readUInt16BE(p + i);
            i += 2;
          }
        }
        quantTables[tq] = table;
      }
    } else if (seg.marker === 0xc4) {
      let i = 0;
      while (i < seg.dataLength) {
        const tc = buf[p + i] ?? 0;
        const klass = tc >> 4;
        const id = tc & 0x0f;
        const counts = buf.subarray(p + i + 1, p + i + 17);
        i += 17;
        let total = 0;
        for (const c of counts) total += c;
        const values = buf.subarray(p + i, p + i + total);
        i += total;
        const table = buildTable(new Uint8Array(counts), new Uint8Array(values));
        if (klass === 0) dcTables[id] = table;
        else acTables[id] = table;
      }
    } else if (seg.marker === 0xdd) {
      restartInterval = buf.readUInt16BE(p);
    } else if (
      seg.marker >= 0xc0 &&
      seg.marker <= 0xcf &&
      seg.marker !== 0xc4 &&
      seg.marker !== 0xc8 &&
      seg.marker !== 0xcc
    ) {
      const count = buf[p + 5] ?? 0;
      for (let c = 0; c < count; c++) {
        const base = p + 6 + c * 3;
        const id = buf[base] ?? 0;
        const sampling = buf[base + 1] ?? 0x11;
        const quantId = buf[base + 2] ?? 0;
        const h = sampling >> 4 || 1;
        const v = sampling & 0x0f || 1;
        maxH = Math.max(maxH, h);
        maxV = Math.max(maxV, v);
        components.push({
          id,
          h,
          v,
          quantId,
          dcTable: 0,
          acTable: 0,
          pred: 0,
          blocksPerLine: 0,
          blocksPerColumn: 0,
          samples: new Int16Array(0),
          stride: 0,
        });
      }
    } else if (seg.marker === 0xda) {
      const count = buf[p] ?? 0;
      for (let c = 0; c < count; c++) {
        const id = buf[p + 1 + c * 2] ?? 0;
        const tables = buf[p + 2 + c * 2] ?? 0;
        const comp = components.find((x) => x.id === id);
        if (comp) {
          comp.dcTable = tables >> 4;
          comp.acTable = tables & 0x0f;
        }
      }
      scanStart = seg.end;
      break;
    }
  }

  if (components.length === 0) throw new ImageError('CORRUPT', 'No components.');
  if (components.length === 4) {
    throw new ImageError('UNSUPPORTED_TYPE', 'CMYK images are not supported.');
  }
  if (scanStart < 0) throw new ImageError('CORRUPT', 'No scan data.');

  const mcuWidth = 8 * maxH;
  const mcuHeight = 8 * maxV;
  const mcusPerLine = Math.ceil(info.width / mcuWidth);
  const mcusPerColumn = Math.ceil(info.height / mcuHeight);

  for (const comp of components) {
    comp.blocksPerLine = Math.ceil((Math.ceil(info.width / 8) * comp.h) / maxH);
    comp.blocksPerColumn = Math.ceil((Math.ceil(info.height / 8) * comp.v) / maxV);
    comp.stride = comp.blocksPerLine * 8;
    comp.samples = new Int16Array(comp.stride * comp.blocksPerColumn * 8);
  }

  const reader = new BitReader(buf, scanStart);
  const coef = new Int32Array(64);
  let sinceRestart = 0;

  for (let mcuY = 0; mcuY < mcusPerColumn; mcuY++) {
    for (let mcuX = 0; mcuX < mcusPerLine; mcuX++) {
      for (const comp of components) {
        for (let by = 0; by < comp.v; by++) {
          for (let bx = 0; bx < comp.h; bx++) {
            const dcT = dcTables[comp.dcTable];
            const acT = acTables[comp.acTable];
            const q = quantTables[comp.quantId];
            if (!dcT || !acT || !q)
              throw new ImageError('CORRUPT', 'Missing Huffman or quant table.');

            coef.fill(0);
            const dcBits = reader.decode(dcT);
            const diff = extend(reader.readBits(dcBits), dcBits);
            comp.pred += diff;
            coef[0] = comp.pred;

            for (let k = 1; k < 64;) {
              const rs = reader.decode(acT);
              const run = rs >> 4;
              const size = rs & 0x0f;
              if (size === 0) {
                if (run === 15) {
                  k += 16;
                  continue;
                }
                break;
              }
              k += run;
              if (k > 63) break;
              coef[k] = extend(reader.readBits(size), size);
              k++;
            }

            const blockCol = mcuX * comp.h + bx;
            const blockRow = mcuY * comp.v + by;
            idctBlock(
              coef,
              q,
              comp.samples,
              comp.stride,
              blockRow * 8 * comp.stride + blockCol * 8,
            );
          }
        }
      }

      sinceRestart++;
      if (restartInterval > 0 && sinceRestart === restartInterval) {
        sinceRestart = 0;
        reader.consumeRestart();
        for (const comp of components) comp.pred = 0;
      }
    }
  }

  // Upsample each component to full resolution via nearest-neighbour on the sample grid.
  const out = new Uint8Array(info.width * info.height * 3);

  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const values: number[] = [];
      for (const comp of components) {
        const sx = Math.min(Math.round((x * comp.h) / maxH), comp.stride - 1);
        const sy = Math.min(Math.round((y * comp.v) / maxV), comp.samples.length / comp.stride - 1);
        values.push(comp.samples[sy * comp.stride + sx] ?? 0);
      }
      const [r0 = 0, g0 = 0, b0 = 0] = values;
      let r: number;
      let g: number;
      let b: number;
      if (components.length === 1) {
        r = r0;
        g = r0;
        b = r0;
      } else {
        const cb = g0 - 128;
        const cr = b0 - 128;
        r = r0 + 1.402 * cr;
        g = r0 - 0.344136 * cb - 0.714136 * cr;
        b = r0 + 1.772 * cb;
      }
      const o = (y * info.width + x) * 3;
      out[o] = Math.max(0, Math.min(255, Math.round(r)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }

  return { width: info.width, height: info.height, pixels: out };
}

/* ------------------------------------------------------------------ PNG (header only) */

/**
 * PNG is accepted only after passing through the browser's own decode, so the server only needs its
 * dimensions. A full PNG decoder is not worth the risk here.
 */
export function readPngSize(buf: Buffer): { width: number; height: number } {
  if (buf.length < 24) throw new ImageError('CORRUPT', 'Truncated PNG.');
  if (buf.toString('ascii', 12, 16) !== 'IHDR') throw new ImageError('CORRUPT', 'PNG has no IHDR.');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) throw new ImageError('CORRUPT', 'Empty PNG.');
  return { width, height };
}

/* ------------------------------------------------------------------ resize */

/** Box-filter downscale to fit within `targetMaxEdge`, preserving aspect ratio. */
export function downscale(
  img: DecodedImage,
  targetMaxEdge: number = IMAGE_LIMITS.targetMaxEdge,
): DecodedImage {
  const longest = Math.max(img.width, img.height);
  if (longest <= targetMaxEdge) return img;
  const factor = longest / targetMaxEdge;
  const width = Math.max(1, Math.round(img.width / factor));
  const height = Math.max(1, Math.round(img.height / factor));
  const out = new Uint8Array(width * height * 3);
  const xRatio = img.width / width;
  const yRatio = img.height / height;
  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor(y * yRatio);
    const sy1 = Math.min(img.height, Math.max(sy0 + 1, Math.floor((y + 1) * yRatio)));
    for (let x = 0; x < width; x++) {
      const sx0 = Math.floor(x * xRatio);
      const sx1 = Math.min(img.width, Math.max(sx0 + 1, Math.floor((x + 1) * xRatio)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const o = (sy * img.width + sx) * 3;
          r += img.pixels[o] ?? 0;
          g += img.pixels[o + 1] ?? 0;
          b += img.pixels[o + 2] ?? 0;
          n++;
        }
      }
      const o = (y * width + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return { width, height, pixels: out };
}

/* ------------------------------------------------------------------ encode */

const STD_LUMINANCE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const STD_CHROMINANCE = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

function scaledTable(base: number[], quality: number): Int32Array {
  const q = Math.max(1, Math.min(100, quality));
  const scale = q < 50 ? 5000 / q : 200 - q * 2;
  const t = new Int32Array(64);
  for (let i = 0; i < 64; i++) {
    t[i] = Math.max(1, Math.min(255, Math.floor(((base[i] ?? 16) * scale + 50) / 100)));
  }
  return t;
}

/** Writes a minimal baseline JPEG: SOI, DQT, SOF0, DHT, SOS, entropy data, EOI. No metadata. */
export function encodeJpeg(img: DecodedImage, quality: number = IMAGE_LIMITS.quality): Buffer {
  const lumQ = scaledTable(STD_LUMINANCE, quality);
  const chromQ = scaledTable(STD_CHROMINANCE, quality);

  const header: number[] = [];
  const push = (...bytes: number[]) => header.push(...bytes);
  const push16 = (v: number) => header.push((v >> 8) & 0xff, v & 0xff);

  // SOI
  push(0xff, 0xd8);
  // DQT (both tables)
  push(0xff, 0xdb);
  push16(2 + 65 * 2);
  push(0x00);
  for (let i = 0; i < 64; i++) push(lumQ[i] ?? 1);
  push(0x01);
  for (let i = 0; i < 64; i++) push(chromQ[i] ?? 1);

  // SOF0
  push(0xff, 0xc0);
  push16(2 + 6 + 9);
  push(8);
  push16(img.height);
  push16(img.width);
  push(3);
  push(1, 0x11, 0x00);
  push(2, 0x11, 0x01);
  push(3, 0x11, 0x01);

  // DHT: standard tables, written as (counts, symbols) pairs.
  const stdDcL = {
    counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
    values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  const stdAcL = {
    counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
    values: [
      0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61,
      0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52,
      0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25,
      0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
      0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64,
      0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83,
      0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
      0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
      0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3,
      0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8,
      0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
    ],
  };
  const stdDcC = {
    counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
    values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  const acValuesC = [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
    0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
    0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
    0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
    0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ];
  const stdAcC = { counts: stdAcL.counts, values: acValuesC };

  const writeDht = (klass: number, id: number, t: { counts: number[]; values: number[] }) => {
    push(0xff, 0xc4);
    push16(2 + 1 + 16 + t.values.length);
    push((klass << 4) | id);
    for (const c of t.counts) push(c);
    for (const v of t.values) push(v);
  };
  writeDht(0, 0, stdDcL);
  writeDht(1, 0, stdAcL);
  writeDht(0, 1, stdDcC);
  writeDht(1, 1, stdAcC);

  // SOS
  push(0xff, 0xda);
  push16(2 + 1 + 6 + 3);
  push(3);
  push(1, 0x00);
  push(2, 0x11);
  push(3, 0x11);
  push(0x00, 0x3f, 0x00);

  // Build canonical code tables for the encoder.
  const toCodes = (t: { counts: number[]; values: number[] }) => {
    const map = new Map<number, { code: number; length: number }>();
    let code = 0;
    let k = 0;
    for (let length = 1; length <= 16; length++) {
      for (let j = 0; j < (t.counts[length - 1] ?? 0); j++) {
        map.set(t.values[k++] ?? 0, { code, length });
        code++;
      }
      code <<= 1;
    }
    return map;
  };
  const encDcL = toCodes(stdDcL);
  const encAcL = toCodes(stdAcL);
  const encDcC = toCodes(stdDcC);
  const encAcC = toCodes(stdAcC);

  const out: number[] = [...header];
  let bitBuf = 0;
  let bitCount = 0;
  const writeBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((value >> i) & 1);
      bitCount++;
      if (bitCount === 8) {
        out.push(bitBuf & 0xff);
        // Byte stuffing: a 0xFF byte in entropy data must be followed by 0x00.
        if ((bitBuf & 0xff) === 0xff) out.push(0x00);
        bitBuf = 0;
        bitCount = 0;
      }
    }
  };
  const writeHuff = (map: Map<number, { code: number; length: number }>, symbol: number) => {
    const entry = map.get(symbol);
    if (!entry) throw new ImageError('CORRUPT', 'Cannot encode symbol.');
    writeBits(entry.code, entry.length);
  };

  const encodeBlock = (
    coef: Int32Array,
    dcMap: Map<number, { code: number; length: number }>,
    acMap: Map<number, { code: number; length: number }>,
    pred: number,
  ): number => {
    let newPred = pred;
    // DC
    const diff = (coef[0] ?? 0) - pred;
    newPred = coef[0] ?? 0;
    let size = 0;
    let v = Math.abs(diff);
    while (v > 0) {
      size++;
      v >>= 1;
    }
    writeHuff(dcMap, size);
    if (size > 0) writeBits(diff < 0 ? diff - 1 : diff, size);
    // AC
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const value = coef[k] ?? 0;
      if (value === 0) {
        run++;
        continue;
      }
      while (run > 15) {
        writeHuff(acMap, 0xf0);
        run -= 16;
      }
      let acSize = 0;
      let av = Math.abs(value);
      while (av > 0) {
        acSize++;
        av >>= 1;
      }
      writeHuff(acMap, (run << 4) | acSize);
      writeBits(value < 0 ? value - 1 : value, acSize);
      run = 0;
    }
    if (run > 0) writeHuff(acMap, 0x00);
    return newPred;
  };

  const fdct = (block: Float64Array, out: Int32Array) => {
    for (let v = 0; v < 8; v++) {
      for (let u = 0; u < 8; u++) {
        let sum = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            sum +=
              (block[y * 8 + x] ?? 0) * (COS[(x * 8 + u) & 63] ?? 0) * (COS[(y * 8 + v) & 63] ?? 0);
          }
        }
        out[v * 8 + u] = Math.round(
          (sum / 4) * ((u === 0 ? Math.SQRT1_2 : 1) * (v === 0 ? Math.SQRT1_2 : 1)),
        );
      }
    }
  };

  const dims = { w: img.width, h: img.height };
  const blocksX = Math.ceil(dims.w / 8);
  const blocksY = Math.ceil(dims.h / 8);
  const yBlock = new Float64Array(64);
  const cbBlock = new Float64Array(64);
  const crBlock = new Float64Array(64);
  const coef = new Int32Array(64);
  let predY = 0;
  let predCb = 0;
  let predCr = 0;

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const px = Math.min(bx * 8 + x, dims.w - 1);
          const py = Math.min(by * 8 + y, dims.h - 1);
          const o = (py * dims.w + px) * 3;
          const r = img.pixels[o] ?? 0;
          const g = img.pixels[o + 1] ?? 0;
          const b = img.pixels[o + 2] ?? 0;
          yBlock[y * 8 + x] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          cbBlock[y * 8 + x] = -0.168736 * r - 0.331264 * g + 0.5 * b;
          crBlock[y * 8 + x] = 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      }
      // Luminance
      fdct(yBlock, coef);
      for (let k = 0; k < 64; k++) coef[k] = Math.round((coef[k] ?? 0) / (lumQ[k] ?? 1));
      predY = encodeBlock(coef, encDcL, encAcL, predY);
      // Chrominance
      fdct(cbBlock, coef);
      for (let k = 0; k < 64; k++) coef[k] = Math.round((coef[k] ?? 0) / (chromQ[k] ?? 1));
      predCb = encodeBlock(coef, encDcC, encAcC, predCb);
      fdct(crBlock, coef);
      for (let k = 0; k < 64; k++) coef[k] = Math.round((coef[k] ?? 0) / (chromQ[k] ?? 1));
      predCr = encodeBlock(coef, encDcC, encAcC, predCr);
    }
  }

  // Flush partial byte with 1-bits.
  if (bitCount > 0) {
    bitBuf = (bitBuf << (8 - bitCount)) | ((1 << (8 - bitCount)) - 1);
    out.push(bitBuf & 0xff);
    if ((bitBuf & 0xff) === 0xff) out.push(0x00);
  }
  out.push(0xff, 0xd9);
  return Buffer.from(out);
}

/* ------------------------------------------------------------------ pipeline */

export type ProcessedImage = {
  bytes: Buffer;
  width: number;
  height: number;
  contentType: 'image/jpeg';
};

/**
 * The entry point the routes use.
 *
 * Validates, decodes, downscales, and re-encodes. The result carries no metadata at all, which is
 * verified by the tests and by the round-trip check below.
 */
export function processImage(input: Buffer, opts: { quality?: number } = {}): ProcessedImage {
  if (input.length === 0) throw new ImageError('EMPTY', 'That file is empty.');
  if (input.length > IMAGE_LIMITS.maxBytes) {
    throw new ImageError('TOO_LARGE', 'That photo is larger than 8 MB.');
  }
  const type = sniffImageType(input);
  if (!type) {
    throw new ImageError('UNSUPPORTED_TYPE', 'That file is not a JPEG, PNG or WebP image.');
  }

  let decoded: DecodedImage;
  if (type === 'jpeg') {
    decoded = decodeJpeg(input);
  } else if (type === 'png') {
    const { width, height } = readPngSize(input);
    // Without a PNG decoder on the server, a PNG is accepted only when the browser re-encoded it —
    // which the submission route enforces by requiring the client to send JPEG. Reaching here means
    // something sent a raw PNG, so it is refused rather than stored unprocessed.
    throw new ImageError(
      'UNSUPPORTED_TYPE',
      `PNG images (${String(width)}x${String(height)}) must be converted to JPEG before upload.`,
    );
  } else {
    throw new ImageError(
      'UNSUPPORTED_TYPE',
      'WebP images must be converted to JPEG before upload.',
    );
  }

  if (decoded.width > IMAGE_LIMITS.maxWidth || decoded.height > IMAGE_LIMITS.maxHeight) {
    throw new ImageError('DIMENSIONS_TOO_LARGE', 'That image is too large.');
  }

  const scaled = downscale(decoded);
  const bytes = encodeJpeg(scaled, opts.quality ?? IMAGE_LIMITS.quality);

  // Belt and braces: re-read what we are about to store and assert it carries no metadata. If the
  // encoder ever regressed and emitted an APPn segment, this throws instead of silently storing it.
  const check = readJpegInfo(bytes);
  if (check.hasMetadata) {
    throw new ImageError('CORRUPT', 'Refusing to store an image with metadata.');
  }

  return { bytes, width: scaled.width, height: scaled.height, contentType: 'image/jpeg' };
}
