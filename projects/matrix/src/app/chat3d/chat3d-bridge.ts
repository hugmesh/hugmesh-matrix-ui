import { InjectionToken } from '@angular/core';
import { SURFACE_ID_PATTERN } from './chat3d-scene.service';
import { Char3dConfig } from './char3d-config';

/**
 * The versioned postMessage protocol between THIS page (the Matrix remote,
 * "host") and the embedded Godot room iframe (the hugmesh-games
 * `shadows-of-the-net` wasm bundle in `mode=matrix`, "game"). It is the
 * postMessage transport of the `Chat3D` JS interface the game exposes via
 * JavaScriptBridge (XR-chat DESIGN §5): every host→game call name is a message
 * type, every game→host callback is a message type, wrapped in the versioned
 * envelope `{v: 1, t: "<type>", args: [...], ...signature-named fields}` —
 * see {@link HOST_CALL_SIGNATURES}. Texture bytes ride as BASE64 STRINGS: the
 * game drains its inbound queue through `JSON.stringify` before GDScript sees
 * it, so a structured-clone ArrayBuffer cannot survive the trip.
 *
 * TRUST BOUNDARY: the game runs on the GAMES origin inside an iframe. The host
 * checks the origin allow-list on EVERY inbound message (and pins the
 * targetOrigin on every outbound postMessage); inbound payloads are clamped by
 * {@link parseGameMessage} before anything touches component state — a
 * compromised or spoofing frame can neither read our messages nor push
 * out-of-range values in.
 */

/** Protocol version — bump on any incompatible envelope change. */
export const CHAT3D_PROTOCOL_VERSION = 1;

/**
 * Base URL of the games portal serving the room's wasm bundle.
 * Env-configurable via the shared global-hook convention this repo already
 * uses everywhere else (`__HUG_BFF_URL__`, `__HUG_MATRIX_URL__`,
 * `__HUG_VOICE_TTS__`, …) — there is NO `__SNAP_*` producer anywhere in the
 * fleet, so a `__SNAP_GAMES_URL__` hook could never be set and the room would
 * silently fall back to a dev URL the served CSP `frame-src` forbids.
 *
 * The default MUST agree with nginx.conf's `$games_origin` map default (which
 * is what the deployed CSP `frame-src` allows) — two disagreeing defaults for
 * the same value is a room that can never load.
 */
export const GAMES_BASE_URL = new InjectionToken<string>('GAMES_BASE_URL', {
  factory: () => (globalThis as any).__HUG_GAMES_URL__ ?? defaultGamesBase(globalThis.location),
});

/**
 * The games base when nothing set `__HUG_GAMES_URL__`. A mesh that is NOT served under hugmesh.net serves its
 * OWN games portal at its own origin (`/_remotes/wasm-fragment/...` answers there) and its gateway's CSP says
 * `frame-src 'self'`, so the public `games.hugmesh.net` is both the wrong mesh's games and a frame that CSP
 * blocks: the room never loads and "Enter VR" stays disabled. Under hugmesh.net the old default stands.
 */
export function defaultGamesBase(loc: Pick<Location, 'origin' | 'hostname'> | undefined): string {
  const host = loc?.hostname ?? '';
  const publicSite = host === 'hugmesh.net' || host.endsWith('.hugmesh.net');
  return !loc || !host || publicSite || host === 'localhost' ? 'https://games.hugmesh.net' : loc.origin;
}

/** Path of the shadows-of-the-net web export inside the games portal (the
 *  chapter asset_url the games registry serves the wasm fragment at). */
export const CHAT3D_BUNDLE_PATH = '/_remotes/wasm-fragment/shadows-of-the-net/index.html';

/**
 * Build the iframe URL for the room.
 *
 * `origin` is NOT decoration: the game's in-frame `Chat3D` shim derives the
 * one origin it will accept messages from (and post messages to) from this
 * query parameter, falling back to `document.referrer` — and our iframe is
 * deliberately `referrerpolicy="no-referrer"`, so WITHOUT this parameter the
 * game resolves no allowed origin and disables its postMessage I/O entirely
 * (both directions). Pass our own `location.origin`.
 */
export function chat3dFrameUrl(gamesBase: string, hostOrigin: string): string {
  return `${gamesBase}${CHAT3D_BUNDLE_PATH}?mode=matrix&origin=${encodeURIComponent(hostOrigin)}`;
}

/** Message types the HOST sends INTO the game (the §5 Chat3D call surface). */
export const HOST_TO_GAME_TYPES = [
  'roster', 'avatar', 'pose', 'body', 'openness', 'blendshapes', 'speaking',
  'expression', 'sticker', 'placeMedia', 'clearMedia', 'stage', 'setLocal', 'enterVR',
  'stand', 'cameraBody', 'watch', 'live',
] as const;
export type HostToGameType = (typeof HOST_TO_GAME_TYPES)[number];

/** Message types the GAME sends OUT to the host (the §5 callback surface,
 *  plus the `ready` bridge handshake the games shim emits once its JS side is
 *  listening — outbound messages queue until it arrives). */
export const GAME_TO_HOST_TYPES = [
  'ready', 'localPose', 'localBody', 'mediaActivate', 'vrState', 'surfaceView',
] as const;
export type GameToHostType = (typeof GAME_TO_HOST_TYPES)[number];

/** A versioned envelope heading INTO the game. */
export interface HostEnvelope {
  v: typeof CHAT3D_PROTOCOL_VERSION;
  t: HostToGameType;
  [key: string]: unknown;
}

/**
 * LIMIT: largest RAW texture payload one `placeMedia` may carry (4 MiB) — the
 * numeric twin of `chat3d_bridge.gd`'s `MAX_MEDIA_BYTES`, enforced on BOTH
 * sides of the bridge.
 *
 * The game's copy of this cap lives inside `toB64()`, which only runs for an
 * ArrayBuffer/TypedArray argument — and the transport that actually shipped is
 * a base64 STRING (the game JSON.stringify()s its inbound queue, which flattens
 * a structured clone to `{}`), so on the real wire that cap is unreachable
 * code. Each side's comments then assumed the OTHER one bounded the payload,
 * which is how a 40 MB attachment became a 53 MB base64 string posted into an
 * iframe. The host refuses to send one (falling back to the label plaque and
 * SAYING so in the console); the game refuses to decode one.
 */
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

/** Room-scale bound for pose coordinates (metres from origin — the chamber is
 *  a ~20m circle; 64 leaves generous slack while stopping runaway floats). */
export const MAX_POSE_COORD = 64;
/** Seat anchors are 0..15 (16-seat ring); -1 = standing/no seat. */
export const MIN_SEAT = -1;
export const MAX_SEAT = 15;
/** One moment of a VR player's head, hands and feet: the numeric twin of the
 *  game's `body_frame.gd` SIZE. This page carries the bytes and never opens
 *  them; the receiving game checks every number in them. */
export const BODY_FRAME_BYTES = 89;
const BODY_FRAME_BASE64 = /^[A-Za-z0-9+/]{119}=$/;

/** A validated game→host message after {@link parseGameMessage}. */
export type GameMessage =
  | { t: 'ready' }
  | { t: 'localPose'; x: number; z: number; yaw: number; seat: number }
  | { t: 'localBody'; bytes: Uint8Array }
  | { t: 'mediaActivate'; surfaceId: string }
  | { t: 'vrState'; active: boolean }
  | { t: 'surfaceView'; surfaceId: string; corners: number[] };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/**
 * Whether `origin` is on the allow-list. EXACT string comparison of full
 * origins — no prefix/suffix matching (a hostile `games.example.com.evil.tld`
 * must never pass). Empty/unknown origins never pass.
 */
export function originAllowed(origin: string, allowList: readonly string[]): boolean {
  return typeof origin === 'string' && origin.length > 0 && allowList.includes(origin);
}

/**
 * Parse + clamp an inbound game→host message. Returns null for anything that
 * is not a well-formed, current-version envelope of a known game→host type —
 * the caller drops it silently (fail-soft; a hostile frame gets no error
 * oracle). Numeric payloads are clamped into scene-sane ranges, surface ids
 * regex-checked, booleans strict.
 */
export function parseGameMessage(data: unknown): GameMessage | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const obj = data as Record<string, unknown>;
  if (obj['v'] !== CHAT3D_PROTOCOL_VERSION) {
    return null;
  }
  const t = obj['t'];
  switch (t) {
    case 'ready':
      return { t: 'ready' };
    case 'localPose': {
      const seat = obj['seat'];
      return {
        t: 'localPose',
        x: clamp(finiteOr(obj['x'], 0), -MAX_POSE_COORD, MAX_POSE_COORD),
        z: clamp(finiteOr(obj['z'], 0), -MAX_POSE_COORD, MAX_POSE_COORD),
        // Yaw is periodic — wrap into (-π..π] rather than clamp (a spun-around
        // avatar is fine; a 1e9 yaw fed onward is not).
        yaw: Math.atan2(Math.sin(finiteOr(obj['yaw'], 0)), Math.cos(finiteOr(obj['yaw'], 0))),
        seat: typeof seat === 'number' && Number.isInteger(seat) ? clamp(seat, MIN_SEAT, MAX_SEAT) : MIN_SEAT,
      };
    }
    case 'localBody': {
      const b64 = obj['b64'];
      if (typeof b64 !== 'string' || !BODY_FRAME_BASE64.test(b64)) {
        return null;
      }
      return { t: 'localBody', bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) };
    }
    case 'mediaActivate': {
      const surfaceId = obj['surfaceId'];
      if (typeof surfaceId !== 'string' || !SURFACE_ID_PATTERN.test(surfaceId)) {
        return null;
      }
      return { t: 'mediaActivate', surfaceId };
    }
    case 'surfaceView': {
      // Where the watched surface is in the frame, as shares of its size: top
      // left, top right, bottom right, bottom left. Empty: out of sight.
      const surfaceId = obj['surfaceId'];
      const corners = obj['corners'];
      if (typeof surfaceId !== 'string' || !SURFACE_ID_PATTERN.test(surfaceId) || !Array.isArray(corners)
        || (corners.length !== 0 && corners.length !== 8)) {
        return null;
      }
      return { t: 'surfaceView', surfaceId, corners: corners.map((v) => clamp(finiteOr(v, 0), -4, 5)) };
    }
    case 'vrState':
      return { t: 'vrState', active: obj['active'] === true };
    default:
      return null;
  }
}

// ───────────────────── Outbound envelope builders ─────────────────────
// Small, typed constructors so every call site emits the exact §5 payload
// shape (and the specs can assert it field-for-field).

/**
 * Argument order per host→game call — the SINGLE source of the envelope
 * mapping, byte-for-byte the game's own `SIGNATURES` table
 * (`chat3d_bridge.gd`) and DESIGN §5's argument names.
 *
 * The game maps an inbound envelope to its call arguments with
 *   `Array.isArray(d.args) ? d.args : sig.map(k => d[k] ?? null)`
 * — i.e. it reads EITHER an `args` array in signature order, or the fields
 * named EXACTLY as below. Any other field name is invisible to it: an
 * envelope carrying `{speaking: true}` instead of `{value: true}` decodes to
 * `null` → `false`, silently, forever. Every builder therefore emits BOTH
 * forms (exactly as the game's own outbound `_emit` does).
 */
export const HOST_CALL_SIGNATURES: Readonly<Record<HostToGameType, readonly string[]>> = {
  roster: ['json'],
  avatar: ['userId', 'configJson'],
  pose: ['userId', 'x', 'z', 'yaw', 'seat'],
  body: ['userId', 'b64'],
  openness: ['userId', 'f'],
  blendshapes: ['userId', 'b64'],
  speaking: ['userId', 'value'],
  expression: ['userId', 'label'],
  sticker: ['userId', 'b64', 'mime'],
  placeMedia: ['surfaceId', 'metaJson', 'pngBase64'],
  clearMedia: ['surfaceId'],
  stage: ['userId', 'value'],
  setLocal: ['userId'],
  enterVR: [],
  stand: [],
  cameraBody: ['b64'],
  watch: ['surfaceId', 'closeUp'],
  live: ['surfaceId'],
} as const;

/** One roster row the game renders a participant from. */
export interface RosterEntry {
  userId: string;
  /** The nametag text. NEVER empty and never a bare mxid — see
   *  {@link mxidLocalpart} for why the fallback matters. */
  name: string;
}

/**
 * `@alice:server` → `alice`; anything unparseable comes back unchanged.
 *
 * The roster row's `name` is documented as the game's nametag source, but the
 * game builds its tag from the mxid LOCALPART and discards the supplied name.
 * Whichever side wins that disagreement, the tag must read the same — so the
 * host's fallback for a member with no display name is now the localpart the
 * game would have derived, not the full mxid it used to send. A game that
 * starts honouring `name` then renders exactly what a game that ignores it
 * renders, instead of flipping every nameless member's tag from `alice` to
 * `@alice:server` the day the sibling half lands.
 */
export function mxidLocalpart(userId: string): string {
  const m = /^@([^:]+):/.exec(userId);
  return m ? m[1] : userId;
}

/**
 * Build one §5 envelope: `{v, t, args:[…]}` PLUS the signature-named fields,
 * so both of the game's decode paths yield identical arguments. `extra`
 * carries fields OUTSIDE the signature (the game ignores them today; they are
 * the forward-compatible slot for billboard mode).
 */
function envelope(t: HostToGameType, args: readonly unknown[], extra: Record<string, unknown> = {}): HostEnvelope {
  const named: Record<string, unknown> = {};
  HOST_CALL_SIGNATURES[t].forEach((key, i) => { named[key] = args[i] ?? null; });
  return { v: 1, t, args: [...args], ...named, ...extra };
}

export const hostMsg = {
  /** §5 `roster(json)` — the argument is a JSON *string*, not an array. */
  roster: (users: RosterEntry[]): HostEnvelope =>
    envelope('roster', [JSON.stringify(users)]),
  /** §5 `avatar(userId, configJson)` — a JSON *string*, or null in billboard
   *  mode (the game then keeps its deterministic guest rig). */
  avatar: (userId: string, config: Char3dConfig | null): HostEnvelope =>
    envelope('avatar', [userId, config === null ? null : JSON.stringify(config)]),
  pose: (userId: string, x: number, z: number, yaw: number, seat: number): HostEnvelope =>
    envelope('pose', [userId, x, z, yaw, seat]),
  body: (userId: string, b64: string): HostEnvelope =>
    envelope('body', [userId, b64]),
  openness: (userId: string, value: number): HostEnvelope =>
    envelope('openness', [userId, value]),
  blendshapes: (userId: string, values: string): HostEnvelope =>
    envelope('blendshapes', [userId, values]),
  speaking: (userId: string, speaking: boolean): HostEnvelope =>
    envelope('speaking', [userId, speaking]),
  expression: (userId: string, label: string): HostEnvelope =>
    envelope('expression', [userId, label]),
  /** §5 `sticker(userId, b64, mime)`: the picture of a flat character. The game
   *  drops it for anybody it has not met, so the roster row must go first; null
   *  gives that member their 3D character back. */
  sticker: (userId: string, b64: string | null, mime: string | null): HostEnvelope =>
    envelope('sticker', [userId, b64, mime]),
  /**
   * §5 `placeMedia(surfaceId, metaJson, pngBase64|null)`. The texture rides as
   * a BASE64 STRING, not an ArrayBuffer: the game drains its inbound queue
   * through `JSON.stringify` before GDScript ever sees it, so a structured
   * clone serializes to `{}` and the decoder (`Marshalls.base64_to_raw`) gets
   * nothing. null = meta-only plaque.
   *
   * The bytes are the UNTRANSCODED original Matrix media (this page has no
   * image encoder, and re-encoding every attachment to PNG in the main thread
   * is not a trade we want), so `pngBase64` is a legacy argument NAME — the
   * payload is whatever the uploader posted (PNG/JPEG/WebP/GIF) and the game
   * tries each decoder in turn. Callers must keep the raw payload at or under
   * {@link MAX_MEDIA_BYTES}.
   */
  placeMedia: (surfaceId: string, meta: { eventId: string; kind: string; label: string }, pngBase64: string | null): HostEnvelope =>
    envelope('placeMedia', [surfaceId, JSON.stringify(meta), pngBase64]),
  clearMedia: (surfaceId: string): HostEnvelope =>
    envelope('clearMedia', [surfaceId]),
  stage: (userId: string, on: boolean): HostEnvelope =>
    envelope('stage', [userId, on]),
  setLocal: (userId: string): HostEnvelope =>
    envelope('setLocal', [userId]),
  enterVR: (): HostEnvelope =>
    envelope('enterVR', []),
  /** Get up from the seat. */
  stand: (): HostEnvelope =>
    envelope('stand', []),
  /** What a camera sees of my own body ({@link CameraBody}), as base64. */
  cameraBody: (b64: string): HostEnvelope =>
    envelope('cameraBody', [b64]),
  /** Say where this surface is in the picture from now on, and move the view up
   *  to it if asked. '' = watch nothing. */
  watch: (surfaceId: string, closeUp: boolean): HostEnvelope =>
    envelope('watch', [surfaceId, closeUp]),
  /** Show what {@link liveFrame} brings on this surface, until something else
   *  is placed on it or it is cleared. */
  live: (surfaceId: string): HostEnvelope =>
    envelope('live', [surfaceId]),
} as const;

/** One moving picture's frame. Not a call: it goes past the game's queue, and its
 *  bitmap is handed over, not copied. */
export interface LiveFrame { v: 1; t: 'frame'; surfaceId: string; bitmap: ImageBitmap }

/**
 * The game's OWN inbound argument mapping, reimplemented verbatim from
 * `chat3d_bridge.gd`'s injected JS shim. Exported so the specs can decode our
 * envelopes exactly as the counterparty does instead of asserting our own
 * field names back at ourselves (the drift that let 7 of 12 call types ship
 * silently broken).
 */
export function decodeAsGame(envelopeIn: Record<string, unknown>): unknown[] | null {
  if (!envelopeIn || envelopeIn['v'] !== CHAT3D_PROTOCOL_VERSION || typeof envelopeIn['t'] !== 'string') {
    return null;
  }
  const sig = HOST_CALL_SIGNATURES[envelopeIn['t'] as HostToGameType];
  if (!sig) {
    return null;
  }
  const args = envelopeIn['args'];
  return Array.isArray(args) ? args : sig.map((k) => (envelopeIn[k] !== undefined ? envelopeIn[k] : null));
}
