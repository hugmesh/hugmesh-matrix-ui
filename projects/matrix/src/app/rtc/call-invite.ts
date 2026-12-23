/** m.call.invite lifetime (ms) — the spec-recommended default. Advertised on
 *  our own offers AND assumed for a peer invite that carries no `lifetime`. */
export const INVITE_LIFETIME_MS = 60_000;

/**
 * LIMIT: the longest `lifetime` we HONOUR from a peer. The field is attacker-
 * controlled — an invite claiming `lifetime: 1e15` must not become eternally
 * answerable.
 */
export const MAX_INVITE_LIFETIME_MS = 120_000;

/**
 * Tolerance for homeserver/client clock disagreement when ageing an invite.
 * Applied in BOTH directions: a far-future `origin_server_ts` would otherwise
 * make an invite fresh forever, which is the same replay hole from the other
 * side.
 */
export const INVITE_CLOCK_SKEW_MS = 60_000;

/** Marker prefix scoping the 3D room's call ids away from the 1:1 call screen. */
export const MESH_CALL_ID_PREFIX = 'c3d-';

/**
 * Is this `m.call.invite` still LIVE, or is it the room's history? Callers read
 * a window of past events, so an old call comes back every time they start.
 *
 * FAIL-CLOSED on a missing/unparseable `origin_server_ts`: the homeserver
 * always stamps it on a /messages chunk, so its absence means we cannot age
 * the event and must not answer it.
 */
export function inviteIsFresh(
  originServerTs: number | undefined, content: Record<string, unknown>, now: number,
): boolean {
  if (typeof originServerTs !== 'number' || !Number.isFinite(originServerTs)) {
    return false;
  }
  const claimed = content['lifetime'];
  const lifetime = typeof claimed === 'number' && Number.isFinite(claimed) && claimed > 0
    ? Math.min(claimed, MAX_INVITE_LIFETIME_MS)
    : INVITE_LIFETIME_MS;
  const age = now - originServerTs;
  return age <= lifetime + INVITE_CLOCK_SKEW_MS && age >= -INVITE_CLOCK_SKEW_MS;
}
