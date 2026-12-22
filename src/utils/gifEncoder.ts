/**
 * Zero-dependency pure-TypeScript animated GIF89a encoder.
 * Encodes small motion-background thumbnail frames (e.g. 140×64, ~16 frames)
 * into a looping base64 data URL using a compact 256-color RGB 6-6-6 + gray palette
 * and standard GIF LZW compression.
 */

const PALETTE_SIZE = 256;
const PALETTE_BITS = 8;

/**
 * Builds a deterministic 256-color palette (6×7×6 = 252 RGB cube colors + 4 neutral darks)
 * well-suited for moody gradient & glow motion backgrounds with zero banding flicker.
 */
function buildPalette(): { table: Uint8Array; mapRgb: (r: number, g: number, b: number) => number } {
  const table = new Uint8Array(PALETTE_SIZE * 3);
  let idx = 0;
  // 6 levels R × 7 levels G × 6 levels B = 252 colors
  const rLevels = [0, 51, 102, 153, 204, 255];
  const gLevels = [0, 42, 85, 128, 170, 212, 255];
  const bLevels = [0, 51, 102, 153, 204, 255];
  for (let ri = 0; ri < 6; ri++) {
    for (let gi = 0; gi < 7; gi++) {
      for (let bi = 0; bi < 6; bi++) {
        table[idx * 3] = rLevels[ri];
        table[idx * 3 + 1] = gLevels[gi];
        table[idx * 3 + 2] = bLevels[bi];
        idx++;
      }
    }
  }
  // 4 extra dark neutral tones for ultra-smooth dark gradients (indices 252..255)
  const darks: Array<[number, number, number]> = [
    [12, 14, 18],
    [22, 25, 32],
    [34, 38, 46],
    [46, 52, 62],
  ];
  for (const [r, g, b] of darks) {
    table[idx * 3] = r;
    table[idx * 3 + 1] = g;
    table[idx * 3 + 2] = b;
    idx++;
  }

  const mapRgb = (r: number, g: number, b: number): number => {
    // Use refined dark tone buckets when very dark
    if (r < 54 && g < 58 && b < 68) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 252; i < 256; i++) {
        const dr = r - table[i * 3];
        const dg = g - table[i * 3 + 1];
        const db = b - table[i * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const qr = Math.round((r / 255) * 5);
      const qg = Math.round((g / 255) * 6);
      const qb = Math.round((b / 255) * 5);
      const cubeIdx = qr * 42 + qg * 6 + qb;
      const cdr = r - table[cubeIdx * 3];
      const cdg = g - table[cubeIdx * 3 + 1];
      const cdb = b - table[cubeIdx * 3 + 2];
      return cdr * cdr + cdg * cdg + cdb * cdb < bestD ? cubeIdx : best;
    }
    const qr = Math.min(5, Math.max(0, Math.round((r / 255) * 5)));
    const qg = Math.min(6, Math.max(0, Math.round((g / 255) * 6)));
    const qb = Math.min(5, Math.max(0, Math.round((b / 255) * 5)));
    return qr * 42 + qg * 6 + qb;
  };

  return { table, mapRgb };
}

function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const maxTableSize = 4096;

  const out: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;

  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;

  // Use a flat Int32 dictionary keyed by (prefix << 8) | suffix
  const dict = new Map<number, number>();

  const emit = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  const reset = () => {
    dict.clear();
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  emit(clearCode);

  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const existing = dict.get(key);
      if (existing !== undefined) {
        prefix = existing;
      } else {
        emit(prefix);
        if (nextCode < maxTableSize) {
          dict.set(key, nextCode++);
          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        } else {
          emit(clearCode);
          reset();
        }
        prefix = k;
      }
    }
    emit(prefix);
  }

  emit(endCode);
  if (bitCount > 0) {
    out.push(bitBuf & 0xff);
  }

  return Uint8Array.from(out);
}

function writeU16LE(buf: number[], value: number) {
  buf.push(value & 0xff, (value >> 8) & 0xff);
}

function writeSubBlocks(buf: number[], data: Uint8Array) {
  for (let i = 0; i < data.length; i += 255) {
    const chunk = data.subarray(i, Math.min(i + 255, data.length));
    buf.push(chunk.length);
    for (let j = 0; j < chunk.length; j++) {
      buf.push(chunk[j]);
    }
  }
  buf.push(0); // block terminator
}

/**
 * Encodes an array of RGBA ImageData frames into an animated looping GIF89a Uint8Array.
 */
export function encodeAnimatedGifBytes(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  delayCs = 12, // 12 centiseconds = 120ms/frame (~8.3 fps)
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('Cannot encode GIF with zero frames.');
  }
  const { table, mapRgb } = buildPalette();
  const buf: number[] = [];

  // GIF89a Header
  buf.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61); // "GIF89a"

  // Logical Screen Descriptor
  writeU16LE(buf, width);
  writeU16LE(buf, height);
  // Global Color Table Flag (1) + Color Res (7) + Sort (0) + Size (7 => 256 colors)
  buf.push(0xf7);
  buf.push(0); // background color index
  buf.push(0); // pixel aspect ratio

  // Global Color Table (256 × 3 bytes)
  for (let i = 0; i < table.length; i++) {
    buf.push(table[i]);
  }

  // Netscape 2.0 Application Extension (infinite loop)
  buf.push(0x21, 0xff, 0x0b);
  const ns = 'NETSCAPE2.0';
  for (let i = 0; i < ns.length; i++) buf.push(ns.charCodeAt(i));
  buf.push(0x03, 0x01, 0x00, 0x00, 0x00);

  const pixelCount = width * height;
  const indices = new Uint8Array(pixelCount);

  for (const rgba of frames) {
    // Simple ordered Bayer 2×2 dither keeps gradients silky inside 256 colors
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pi = y * width + x;
        const off = pi * 4;
        const bayer = (((x & 1) * 2 + (y & 1)) - 1.5) * 4.5;
        const r = Math.min(255, Math.max(0, rgba[off] + bayer));
        const g = Math.min(255, Math.max(0, rgba[off + 1] + bayer));
        const b = Math.min(255, Math.max(0, rgba[off + 2] + bayer));
        indices[pi] = mapRgb(r, g, b);
      }
    }

    // Graphic Control Extension
    buf.push(0x21, 0xf9, 0x04, 0x04); // disposal=1 (leave)
    writeU16LE(buf, Math.max(2, Math.round(delayCs)));
    buf.push(0x00, 0x00);

    // Image Descriptor
    buf.push(0x2c);
    writeU16LE(buf, 0);
    writeU16LE(buf, 0);
    writeU16LE(buf, width);
    writeU16LE(buf, height);
    buf.push(0x00); // no local color table

    // LZW Image Data
    buf.push(PALETTE_BITS);
    const compressed = lzwEncode(indices, PALETTE_BITS);
    writeSubBlocks(buf, compressed);
  }

  buf.push(0x3b); // GIF Trailer
  return Uint8Array.from(buf);
}

/**
 * Encodes RGBA frame buffers into a `data:image/gif;base64,...` URL usable directly in `<img src=... />`.
 */
export function encodeAnimatedGifDataUrl(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  delayCs = 12,
): string {
  const bytes = encodeAnimatedGifBytes(frames, width, height, delayCs);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return `data:image/gif;base64,${btoa(binary)}`;
}
