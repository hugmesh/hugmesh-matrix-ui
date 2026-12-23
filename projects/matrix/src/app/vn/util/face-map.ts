/**
 * Where the face is in a picture of a character.
 *
 * A flat picture has no jaw to open, so the character makers write down where
 * the mouth and eyes ended up, and whoever shows the picture draws the talking
 * mouth there. The note travels inside the PNG itself, in a `hug-face` text
 * chunk, so it survives upload, download and re-posting:
 *
 *   {"v":1,"mouth":[x,y,w,h],"eyes":[[x,y,w,h]],"line":"#rrggbb","skin":"#rrggbb"}
 *
 * Boxes are [left, top, width, height] as fractions of the picture; only
 * `mouth` is required. The picture may come from anybody, so everything read
 * here is checked and clamped.
 *
 * The same file lives in the matrix UI (vn/util), the character studio and the
 * character forge (util): native federation forbids importing across remotes.
 * The Godot games read the same note (face_map.gd). Change them together.
 */
export type FaceBox = readonly [x: number, y: number, w: number, h: number];

export interface FaceMap {
  mouth: FaceBox;
  eyes: FaceBox[];
  /** Colour of the drawn lines. */
  line: string;
  /** Colour of a shut eyelid, or null when it is not known (then no blinking). */
  skin: string | null;
}

export interface FacedPicture {
  face: FaceMap;
  /** Width over height of the picture. */
  aspect: number;
}

const KEYWORD = 'hug-face';
const MAX_TEXT = 2048;
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Signature plus the header chunk, which is always 25 bytes. */
const HEADER_END = 33;

/** The face note of a PNG, or null when it is not a PNG or has no usable note. */
export function readFace(png: ArrayBuffer): FacedPicture | null {
  const bytes = new Uint8Array(png);
  if (!isPng(bytes)) {
    return null;
  }
  const view = new DataView(png);
  const aspect = view.getUint32(16) / view.getUint32(20);
  if (!(aspect > 0.05 && aspect < 20)) {
    return null;
  }
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const kind = ascii(bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length || kind === 'IDAT' || kind === 'IEND') {
      return null;
    }
    if (kind === 'tEXt' && length <= MAX_TEXT) {
      const [keyword, text] = ascii(bytes.subarray(at + 8, at + 8 + length)).split('\0');
      if (keyword === KEYWORD) {
        const face = parse(text ?? '');
        return face && { face, aspect };
      }
    }
    at += 12 + length;
  }
  return null;
}

/** The same PNG carrying `face`. Anything that is not a PNG comes back unchanged. */
export async function writeFace(png: Blob, face: FaceMap | null): Promise<Blob> {
  const bytes = new Uint8Array(await png.arrayBuffer());
  if (!face || !isPng(bytes)) {
    return png;
  }
  const round = (b: FaceBox) => b.map(v => Math.round(v * 10000) / 10000);
  const note = { v: 1, mouth: round(face.mouth), eyes: face.eyes.map(round), line: face.line,
    ...(face.skin ? { skin: face.skin } : {}) };
  const body = Uint8Array.from(`tEXt${KEYWORD}\0${JSON.stringify(note)}`, c => c.charCodeAt(0));
  const chunk = new Uint8Array(body.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, body.length - 4);
  chunk.set(body, 4);
  view.setUint32(body.length + 4, crc32(body));
  return new Blob([bytes.slice(0, HEADER_END), chunk, bytes.slice(HEADER_END)], { type: 'image/png' });
}

/** A trusted face from an untrusted one, or null when it names no usable mouth. */
export function cleanFace(raw: unknown): FaceMap | null {
  const obj = raw as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object' || obj['v'] !== 1) {
    return null;
  }
  const mouth = box(obj['mouth']);
  if (!mouth) {
    return null;
  }
  const eyes = Array.isArray(obj['eyes']) ? obj['eyes'].slice(0, 2).map(box) : [];
  return {
    mouth,
    eyes: eyes.filter((e): e is FaceBox => e !== null),
    line: hex(obj['line']) ?? '#2f2f2f',
    skin: hex(obj['skin']),
  };
}

function parse(text: string): FaceMap | null {
  try {
    return cleanFace(JSON.parse(text));
  } catch {
    return null;
  }
}

function box(raw: unknown): FaceBox | null {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return null;
  }
  const [x, y, w, h] = raw as number[];
  const inside = x >= 0 && y >= 0 && x + w <= 1.0001 && y + h <= 1.0001;
  return inside && w >= 0.005 && h >= 0.001 ? [x, y, w, h] : null;
}

function hex(raw: unknown): string | null {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : null;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > HEADER_END && SIGNATURE.every((b, i) => bytes[i] === b);
}

function ascii(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes);
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
