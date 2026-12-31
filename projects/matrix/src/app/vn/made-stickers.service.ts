import { Injectable } from '@angular/core';
import { SVG } from './character-pack.service';

/** A sticker saved from a character maker, with its picture. */
export interface MadeSticker { id: string; label: string; picture: Blob }

const BASE = '/bff/user/character/stickers';
/** Newest first; more than this is for the page with all stickers. */
const MAX = 40;

/**
 * The member's own stickers from the character makers. They are kept by the mesh, not by the chat server, so the chat
 * has to ask for them. Without an answer (a mesh without the makers, signed out) there are none.
 */
@Injectable({ providedIn: 'root' })
export class MadeStickersService {
  async list(): Promise<MadeSticker[]> {
    try {
      const r = await fetch(BASE, { credentials: 'include' });
      const rows: unknown = r.ok ? await r.json() : [];
      if (!Array.isArray(rows)) return [];
      const own = rows.filter((s) => typeof s?.id === 'string' && s.status !== 'REJECTED').slice(0, MAX);
      const got = await Promise.all(own.map(async (s): Promise<MadeSticker | null> => {
        const b = await fetch(`${BASE}/${encodeURIComponent(s.id)}/body`, { credentials: 'include' }).catch(() => null);
        const picture = b?.ok ? await b.blob() : null;
        return picture?.type.startsWith('image/') && picture.type !== SVG
          ? { id: s.id, label: String(s.label || s.expression || 'sticker'), picture } : null;
      }));
      return got.filter((s) => s !== null);
    } catch {
      return [];
    }
  }

  /** The drawing behind a still one, which stays sharp at any size. Null for the ones that are only a picture. */
  async drawing(s: { id: string; picture: Blob }): Promise<Blob | null> {
    if (s.picture.type !== 'image/png') return null;
    const r = await fetch(`${BASE}/${encodeURIComponent(s.id)}/svg`, { credentials: 'include' }).catch(() => null);
    const got = r?.ok ? await r.blob() : null;
    return got?.type.startsWith(SVG) ? new Blob([got], { type: SVG }) : null;
  }
}
