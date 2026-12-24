import { Injectable, signal } from '@angular/core';
import { INVITE_LIFETIME_MS, MESH_CALL_ID_PREFIX, inviteIsFresh } from '../rtc/call-invite';
import {
  LanePc, LaneSender, LaneTracks, PICTURE, PICTURE_SOUND, VOICE, answerLanes, batchCandidates, fillLanes, onePath, openLanes,
} from './media-lanes';

/**
 * One person who has the room open twice, on a headset and on a computer say.
 * Everybody in a Matrix room is one user, so without this the two fight over the
 * same character and the same connections. The two pages find each other through
 * the room's own `m.call.*` signals (only events that I sent myself count, which
 * the homeserver vouches for) and open a direct connection:
 *
 *  - the MAIN device (the one that can do VR; else the one that was there first)
 *    is the person: it talks to everybody else, and what it hears and shows it
 *    passes on;
 *  - the HELPER lends it a camera, a microphone and windows, and shows the room.
 *
 * When either goes away the other carries on alone.
 */
export type DeviceRole = 'alone' | 'main' | 'helper';

/** What the other device is and has switched on. */
export interface OtherDevice { vr: boolean; inVr: boolean; mic: boolean; camera: boolean }

export const LINK_CALL_PREFIX = `${MESH_CALL_ID_PREFIX}own-`;
const DEVICE_FIELD = 'net.hugmesh.device';
const CHANNEL = 'own-device';
/** Nobody answers: there is no other device (any more). A page that is busy with
 *  loading the room has to have looked for the answer this often as well. */
export const ANSWER_WAIT_MS = 4_000;
export const ANSWER_LOOKS = 3;
const LONGEST_WAIT_MS = 30_000;
/** They answered: this long for the connection itself. */
export const CONNECT_WAIT_MS = 25_000;
const BEAT_MS = 2_000;
/** A headset that is taken off falls silent without a word. */
export const SILENCE_MS = 9_000;
/** When to look for a lost device again. */
const RETRY_MS = [5_000, 20_000, 60_000];

interface LinkPc extends LanePc {
  createOffer(): Promise<RTCSessionDescriptionInit>;
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(d: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(c: RTCIceCandidateInit): Promise<void>;
  createDataChannel(label: string, init?: RTCDataChannelInit): LinkChannel;
  close(): void;
  remoteDescription: unknown;
  connectionState: string;
  onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null;
  ontrack: ((ev: { track: MediaStreamTrack; transceiver?: unknown }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  ondatachannel: ((ev: { channel: LinkChannel }) => void) | null;
}
interface LinkChannel {
  readyState: string;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

interface Attempt {
  callId: string;
  invited: boolean;
  remoteParty: string;
  pc: LinkPc;
  channel: LinkChannel | null;
  lanes: LaneSender[];
  candidates: RTCIceCandidateInit[];
  vr: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  up: boolean;
  heard: number;
  tracks: (MediaStreamTrack | null)[];
  began: number;
  looks: number;
}

export interface LinkSetup {
  party: string;
  me: string;
  vr: boolean;
  ice: RTCIceServer[];
  signal: (type: string, content: Record<string, unknown>) => Promise<unknown>;
}

@Injectable({ providedIn: 'root' })
export class OwnDeviceLink {
  pcFactory: (config: RTCConfiguration) => LinkPc = (config) => new RTCPeerConnection(config) as unknown as LinkPc;
  now: () => number = () => Date.now();

  readonly role = signal<DeviceRole>('alone');
  readonly other = signal<OtherDevice | null>(null);

  /** I am the helper now: let go of everybody, and only then resolve. */
  onHelper: () => Promise<void> = async () => undefined;
  /** I am the one the others talk to (again). */
  onActive: () => void = () => undefined;
  onMessage: (msg: Record<string, unknown>) => void = () => undefined;
  /** The other device's voice, window and its sound; null for what is not there. */
  onTracks: (tracks: LaneTracks) => void = () => undefined;

  private setup: LinkSetup | null = null;
  private at: Attempt | null = null;
  private mine: LaneTracks = [];
  private state = { inVr: false, mic: false, camera: false };
  private beat: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private lastInvite = 0;
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && this.retries > 0 && !this.at) {
      void this.invite();
    }
  };

  begin(setup: LinkSetup): void {
    this.end();
    this.setup = setup;
    this.beat = setInterval(() => this.tick(), BEAT_MS);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  /** Leave the room: the other one takes over at once. */
  end(): void {
    this.setup = null;
    this.send({ t: 'bye' });
    this.drop();
    for (const t of [this.retry, this.beat]) {
      if (t !== null) {
        clearTimeout(t);
      }
    }
    this.retry = this.beat = null;
    this.retries = 0;
    document.removeEventListener('visibilitychange', this.onVisible);
    this.role.set('alone');
    this.other.set(null);
  }

  /** Look for another device of mine. Resolves when it is clear who is who. */
  async invite(): Promise<void> {
    const setup = this.setup;
    if (!setup || this.at) {
      return;
    }
    this.lastInvite = this.now();
    const at = this.attempt(`${LINK_CALL_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, true);
    this.wire(at, at.pc.createDataChannel(CHANNEL));
    at.lanes = openLanes(at.pc, this.mine);
    this.waitForAnswer(at);
    try {
      const offer = await at.pc.createOffer();
      await at.pc.setLocalDescription(offer);
      await setup.signal('m.call.invite', {
        call_id: at.callId, lifetime: INVITE_LIFETIME_MS, invitee: setup.me, offer, [DEVICE_FIELD]: { vr: setup.vr },
      });
    } catch {
      this.lost(at);
    }
  }

  /** One of my own signals from another page. */
  async handle(type: string, content: Record<string, unknown>, serverTs?: number): Promise<void> {
    const setup = this.setup;
    const callId = String(content['call_id'] ?? '');
    const party = String(content['party_id'] ?? '');
    if (!setup || !party || party === setup.party) {
      return;
    }
    if (!callId.startsWith(LINK_CALL_PREFIX)) {
      // It is calling the others itself, so it does not know of me.
      if (type === 'm.call.invite' && !this.at && this.now() - this.lastInvite > 30_000
        && inviteIsFresh(serverTs, content, this.now())) {
        await this.invite();
      }
      return;
    }
    const at = this.at;
    if (type === 'm.call.invite') {
      if (!inviteIsFresh(serverTs, content, this.now())) {
        return;
      }
      if (at?.invited && !at.remoteParty && setup.party < party) {
        return; // both asked at once: mine stands
      }
      await this.answer(callId, party, content);
      return;
    }
    if (!at || at.callId !== callId) {
      return;
    }
    if (type === 'm.call.answer' && at.invited && !at.remoteParty) {
      at.remoteParty = party;
      at.vr = deviceVr(content);
      this.giveUpAfter(at, CONNECT_WAIT_MS);
      try {
        await at.pc.setRemoteDescription(content['answer'] as RTCSessionDescriptionInit);
        await this.flush(at);
      } catch {
        this.lost(at);
      }
    } else if (type === 'm.call.candidates') {
      const list = Array.isArray(content['candidates']) ? content['candidates'] : [];
      at.candidates.push(...list.filter((c) => c && typeof c === 'object').slice(0, 64) as RTCIceCandidateInit[]);
      await this.flush(at);
    }
  }

  /** The room's signals were read once more, and handled. */
  looked(): void {
    if (this.at) {
      this.at.looks++;
    }
  }

  send(msg: Record<string, unknown>): void {
    const channel = this.at?.channel;
    if (channel?.readyState === 'open') {
      try {
        channel.send(JSON.stringify(msg));
      } catch { /* it is closing */ }
    }
  }

  /** My microphone and window, for the other device to use. */
  setTracks(tracks: LaneTracks): void {
    this.mine = tracks;
    if (this.at) {
      void fillLanes(this.at.lanes, tracks);
    }
  }

  setState(state: { inVr: boolean; mic: boolean; camera: boolean }): void {
    this.state = state;
    this.send({ t: 'state', ...state });
  }

  /** Public for specs: once every two seconds. */
  tick(): void {
    this.send({ t: 'state', ...this.state });
    if (this.at?.up && this.now() - this.at.heard > SILENCE_MS) {
      this.lost(this.at);
    }
  }

  private async answer(callId: string, party: string, content: Record<string, unknown>): Promise<void> {
    this.drop();
    const at = this.attempt(callId, false);
    at.remoteParty = party;
    at.vr = deviceVr(content);
    this.giveUpAfter(at, CONNECT_WAIT_MS);
    at.pc.ondatachannel = (ev) => this.wire(at, ev.channel);
    try {
      await at.pc.setRemoteDescription(content['offer'] as RTCSessionDescriptionInit);
      at.lanes = await answerLanes(at.pc, this.mine);
      await this.flush(at);
      const answer = await at.pc.createAnswer();
      await at.pc.setLocalDescription(answer);
      await this.setup?.signal('m.call.answer', { call_id: callId, answer, [DEVICE_FIELD]: { vr: this.setup.vr } });
    } catch {
      this.lost(at);
    }
  }

  private attempt(callId: string, invited: boolean): Attempt {
    const setup = this.setup!;
    const pc = this.pcFactory(onePath(setup.ice));
    const at: Attempt = {
      callId, invited, remoteParty: '', pc, channel: null, lanes: [], candidates: [], vr: false, timer: null,
      up: false, heard: this.now(), tracks: [null, null, null],
      began: this.now(), looks: 0,
    };
    this.at = at;
    pc.onicecandidate = batchCandidates((candidates) => {
      if (this.at === at) {
        void setup.signal('m.call.candidates', { call_id: callId, candidates });
      }
    });
    pc.ontrack = (ev) => {
      const lane = Math.max(0, pc.getTransceivers().indexOf(ev.transceiver as never));
      at.tracks[lane] = ev.track;
      this.tellTracks(at);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.lost(at);
      }
    };
    return at;
  }

  private wire(at: Attempt, channel: LinkChannel): void {
    at.channel = channel;
    channel.onopen = () => void this.opened(at);
    channel.onclose = () => this.lost(at);
    channel.onmessage = (ev) => {
      if (typeof ev.data !== 'string' || this.at !== at) {
        return;
      }
      let msg: Record<string, unknown> | null = null;
      try {
        msg = JSON.parse(ev.data);
      } catch { /* not ours */ }
      if (msg && typeof msg === 'object') {
        this.received(at, msg);
      }
    };
    if (channel.readyState === 'open') {
      void this.opened(at);
    }
  }

  private async opened(at: Attempt): Promise<void> {
    if (this.at !== at || at.up || !this.setup) {
      return;
    }
    at.up = true;
    at.heard = this.now();
    this.retries = 0;
    this.other.set({ vr: at.vr, inVr: false, mic: false, camera: false });
    this.send({ t: 'state', ...this.state });
    // The one that can do VR; else the one that was here first, which answered.
    const main = this.setup.vr !== at.vr ? this.setup.vr : !at.invited;
    this.role.set(main ? 'main' : 'helper');
    if (main) {
      // Until the other has let go of everybody, or soon at any rate.
      this.giveUpAfter(at, 3_000, () => this.onActive());
    } else {
      this.clearTimer(at);
      await this.onHelper();
      this.send({ t: 'yielded' });
    }
    this.tellTracks(at);
  }

  private received(at: Attempt, msg: Record<string, unknown>): void {
    at.heard = this.now();
    switch (msg['t']) {
      case 'state': {
        const next = { vr: at.vr, inVr: msg['inVr'] === true, mic: msg['mic'] === true, camera: msg['camera'] === true };
        if (JSON.stringify(next) !== JSON.stringify(this.other())) {
          this.other.set(next);
          this.tellTracks(at);
        }
        return;
      }
      case 'yielded':
        this.clearTimer(at);
        this.onActive();
        return;
      case 'bye':
        this.lost(at, false);
        return;
      default:
        this.onMessage(msg);
    }
  }

  private tellTracks(at: Attempt): void {
    if (at.up && this.at === at) {
      this.onTracks([this.other()?.mic ? at.tracks[VOICE] : null, at.tracks[PICTURE], at.tracks[PICTURE_SOUND]]);
    }
  }

  private lost(at: Attempt, again = true): void {
    if (this.at !== at) {
      return;
    }
    const was = at.up;
    this.drop();
    this.role.set('alone');
    this.other.set(null);
    this.onTracks([null, null, null]);
    this.onActive();
    if (this.setup && again && (was || this.retries > 0) && this.retries < RETRY_MS.length) {
      this.retry = setTimeout(() => void this.invite(), RETRY_MS[this.retries++]);
    }
  }

  private drop(): void {
    const at = this.at;
    this.at = null;
    if (!at) {
      return;
    }
    this.clearTimer(at);
    if (this.retry !== null) {
      clearTimeout(this.retry);
      this.retry = null;
    }
    if (at.channel) {
      at.channel.onclose = at.channel.onmessage = at.channel.onopen = null;
    }
    at.pc.onconnectionstatechange = at.pc.ontrack = at.pc.onicecandidate = null;
    try {
      // Not at once: a goodbye may still be on its way out.
      const { pc } = at;
      setTimeout(() => pc.close(), 250);
    } catch { /* closed already */ }
  }

  private waitForAnswer(at: Attempt): void {
    this.giveUpAfter(at, at.looks ? 1_000 : ANSWER_WAIT_MS, () => {
      if (at.looks < ANSWER_LOOKS && this.now() - at.began < LONGEST_WAIT_MS) {
        this.waitForAnswer(at);
      } else {
        this.lost(at);
      }
    });
  }

  private giveUpAfter(at: Attempt, ms: number, then: () => void = () => this.lost(at)): void {
    this.clearTimer(at);
    at.timer = setTimeout(() => {
      if (this.at === at) {
        then();
      }
    }, ms);
  }

  private clearTimer(at: Attempt): void {
    if (at.timer !== null) {
      clearTimeout(at.timer);
      at.timer = null;
    }
  }

  private async flush(at: Attempt): Promise<void> {
    if (at.pc.remoteDescription) {
      for (const c of at.candidates.splice(0)) {
        await at.pc.addIceCandidate(c).catch(() => undefined);
      }
    }
  }
}

function deviceVr(content: Record<string, unknown>): boolean {
  return (content[DEVICE_FIELD] as { vr?: unknown } | undefined)?.vr === true;
}
