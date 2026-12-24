/**
 * The three media lanes of every connection, always there and always in this
 * order: a voice, a moving picture and that picture's sound. An empty lane costs
 * nothing, and because it is there from the start, a microphone or a shared
 * window can come and go later without agreeing on the connection again. It also
 * means that somebody without a microphone still hears everybody.
 */
export const LANES = ['audio', 'video', 'audio'] as const;
export const VOICE = 0;
export const PICTURE = 1;
export const PICTURE_SOUND = 2;

export type LaneTracks = readonly (MediaStreamTrack | null | undefined)[];

export interface LaneSender {
  replaceTrack(track: MediaStreamTrack | null): Promise<void>;
  getParameters?(): RTCRtpSendParameters;
  setParameters?(p: RTCRtpSendParameters): Promise<void>;
}
export interface LaneTransceiver { sender: LaneSender; direction: string }
export interface LanePc {
  addTransceiver(what: MediaStreamTrack | string, init?: RTCRtpTransceiverInit): LaneTransceiver;
  getTransceivers(): LaneTransceiver[];
}

/** Enough for a film in 720p; without a limit eight watchers take the whole line. */
const PICTURE_BITRATE = 2_500_000;

function limit(sender: LaneSender | undefined): void {
  try {
    const p = sender?.getParameters?.();
    if (p?.encodings?.length) {
      p.encodings[0].maxBitrate = PICTURE_BITRATE;
      void sender!.setParameters?.(p).catch(() => undefined);
    }
  } catch { /* the browser's own limit does */ }
}

/** Whoever offers opens the lanes, before the offer is made. */
export function openLanes(pc: LanePc, tracks: LaneTracks): LaneSender[] {
  const senders = LANES.map((kind, i) => pc.addTransceiver(tracks[i] ?? kind, { direction: 'sendrecv' }).sender);
  limit(senders[PICTURE]);
  return senders;
}

/** Whoever answers finds them, once the offer is in place. */
export async function answerLanes(pc: LanePc, tracks: LaneTracks): Promise<LaneSender[]> {
  const lanes = pc.getTransceivers().slice(0, LANES.length);
  for (const lane of lanes) {
    lane.direction = 'sendrecv';
  }
  const senders = lanes.map((l) => l.sender);
  await fillLanes(senders, tracks);
  return senders;
}

export async function fillLanes(senders: LaneSender[], tracks: LaneTracks): Promise<void> {
  await Promise.all(senders.map((s, i) => s.replaceTrack(tracks[i] ?? null).catch(() => undefined)));
  limit(senders[PICTURE]);
}

/** One path for all lanes. Without it the browser tries every network of this
 *  computer once for each lane. */
export function onePath(iceServers: RTCIceServer[]): RTCConfiguration {
  return { iceServers, bundlePolicy: 'max-bundle' };
}

/** How long addresses are collected before they are sent (ms). */
export const CANDIDATE_BATCH_MS = 150;

/** Sends the addresses that a connection finds together: each message is an event
 *  in the room, and a homeserver lets nobody post dozens at once. */
export function batchCandidates(send: (candidates: RTCIceCandidateInit[]) => void): (ev: { candidate: RTCIceCandidate | null }) => void {
  let found: RTCIceCandidateInit[] = [];
  return ({ candidate }) => {
    if (!candidate) {
      return;
    }
    if (!found.length) {
      setTimeout(() => {
        send(found);
        found = [];
      }, CANDIDATE_BATCH_MS);
    }
    found.push(candidate.toJSON ? candidate.toJSON() : candidate);
  };
}
