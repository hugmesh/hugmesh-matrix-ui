import { Injectable, inject } from '@angular/core';
import { MatrixService } from '../matrix.service';
import { FacedPicture, readFace } from './util/face-map';

/** A character picture ready for an `<img>`, with where its face is when it says so. */
export interface CharacterPicture {
  url: string;
  face: FacedPicture | null;
}

/** LIMIT: the biggest original picture worth downloading for one character. */
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;

/**
 * Loads a character picture as an object URL. PNGs come in full, because the
 * homeserver's thumbnails drop the note that says where the mouth is; anything
 * else (or too big) comes as a thumbnail. The caller owns, and revokes, the URL.
 */
@Injectable({ providedIn: 'root' })
export class CharacterPictureService {
  private readonly matrix = inject(MatrixService);

  /** Null when the picture cannot be loaded; never throws. */
  async load(mxc: string, method: 'scale' | 'crop' = 'scale'): Promise<CharacterPicture | null> {
    try {
      const bytes = await this.matrix.fetchMediaBytes(mxc, { maxBytes: MAX_PICTURE_BYTES });
      if (bytes && imageMime(bytes) === 'image/png') {
        return { url: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), face: readFace(bytes) };
      }
      if (bytes && String.fromCharCode(...new Uint8Array(bytes.slice(0, 4))) === 'GIF8') { // a still thumbnail would not move
        return { url: URL.createObjectURL(new Blob([bytes], { type: 'image/gif' })), face: null };
      }
      const url = await this.matrix.fetchMediaObjectUrl(mxc, { thumbnail: true, w: 640, h: 640, method });
      return url ? { url, face: null } : null;
    } catch {
      return null;
    }
  }
}

/** The kind of picture these bytes are, from their first bytes; null for any other. */
export function imageMime(bytes: ArrayBuffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const head = String.fromCharCode(...new Uint8Array(bytes.slice(0, 12)));
  if (head.startsWith('\x89PNG')) {
    return 'image/png';
  }
  if (head.startsWith('\xff\xd8\xff')) {
    return 'image/jpeg';
  }
  return head.startsWith('RIFF') && head.endsWith('WEBP') ? 'image/webp' : null;
}
