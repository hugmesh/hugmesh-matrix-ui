import { signal } from '@angular/core';
import { YOUTUBE_EMBED_ORIGIN } from './youtube';

/** What a player is doing, for its buttons. Seconds, and a volume of 0..1. */
export interface PlayerState {
  playing: boolean;
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
}

export interface TvPlayer {
  readonly state: ReturnType<typeof signal<PlayerState>>;
  readonly problem: ReturnType<typeof signal<string>>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  volume(v: number): void;
  mute(on: boolean): void;
  close(): void;
}

const START: PlayerState = { playing: false, time: 0, duration: 0, volume: 1, muted: false };

const YOUTUBE_PROBLEMS: Record<number, string> = {
  2: 'YouTube does not know this video.',
  5: 'Your browser cannot play this video.',
  100: 'This video was removed from YouTube, or it is private.',
  101: 'The owner of this video only lets it play on YouTube itself.',
  150: 'The owner of this video only lets it play on YouTube itself.',
};

/** YouTube's own player in a frame, driven by messages: none of its scripts run
 *  in this page. */
export class YoutubePlayer implements TvPlayer {
  readonly state = signal<PlayerState>(START);
  readonly problem = signal('');
  private hello: ReturnType<typeof setInterval> | null = null;
  private readonly onMessage = (ev: MessageEvent) => this.heard(ev);

  constructor(private readonly frame: () => Window | null | undefined) {
    window.addEventListener('message', this.onMessage);
    // It says nothing until asked, and is deaf while it loads.
    this.hello = setInterval(() => this.post({ event: 'listening', id: 1, channel: 'widget' }), 250);
  }

  play(): void { this.call('playVideo'); }
  pause(): void { this.call('pauseVideo'); }

  seek(seconds: number): void {
    this.call('seekTo', seconds, true);
    this.state.update((s) => ({ ...s, time: seconds }));
  }

  volume(v: number): void {
    this.call('setVolume', Math.round(v * 100));
    if (v > 0 && this.state().muted) {
      this.mute(false);
    }
    this.state.update((s) => ({ ...s, volume: v }));
  }

  mute(on: boolean): void {
    this.call(on ? 'mute' : 'unMute');
    this.state.update((s) => ({ ...s, muted: on }));
  }

  close(): void {
    window.removeEventListener('message', this.onMessage);
    this.quiet();
  }

  private quiet(): void {
    if (this.hello !== null) {
      clearInterval(this.hello);
      this.hello = null;
    }
  }

  private call(func: string, ...args: unknown[]): void {
    this.post({ event: 'command', func, args });
  }

  private post(msg: unknown): void {
    this.frame()?.postMessage(JSON.stringify(msg), YOUTUBE_EMBED_ORIGIN);
  }

  private heard(ev: MessageEvent): void {
    if (ev.origin !== YOUTUBE_EMBED_ORIGIN || ev.source !== this.frame() || typeof ev.data !== 'string') {
      return;
    }
    let msg: { event?: string; info?: unknown };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    this.quiet();
    if (msg.event === 'onError') {
      this.problem.set(YOUTUBE_PROBLEMS[Number(msg.info)] ?? 'YouTube cannot play this video here.');
      return;
    }
    const info = msg.info as Record<string, unknown> | null;
    if (!info || typeof info !== 'object') {
      return;
    }
    const num = (key: string, old: number, scale = 1) =>
      (typeof info[key] === 'number' && Number.isFinite(info[key]) ? (info[key] as number) / scale : old);
    this.state.update((s) => ({
      // 1 plays, 3 loads and then plays on.
      playing: 'playerState' in info ? info['playerState'] === 1 || info['playerState'] === 3 : s.playing,
      time: num('currentTime', s.time),
      duration: num('duration', s.duration),
      volume: num('volume', s.volume, 100),
      muted: typeof info['muted'] === 'boolean' ? info['muted'] : s.muted,
    }));
  }
}

/** A video of the chat, or a window somebody shares, in a video element. */
export class ElementPlayer implements TvPlayer {
  readonly state = signal<PlayerState>(START);
  readonly problem = signal('');
  private readonly off = new AbortController();

  constructor(readonly video: HTMLVideoElement, live: boolean) {
    const tell = () => this.state.set({
      playing: !video.paused && !video.ended,
      time: video.currentTime,
      duration: live || !Number.isFinite(video.duration) ? 0 : video.duration,
      volume: video.volume,
      muted: video.muted,
    });
    for (const type of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'volumechange', 'seeked']) {
      video.addEventListener(type, tell, { signal: this.off.signal });
    }
    video.addEventListener('error', () => this.problem.set('Your browser cannot play this video.'), { signal: this.off.signal });
  }

  play(): void {
    this.video.play().catch(() => {
      if (!this.video.muted && this.video.paused) {
        // Sound may only start after a press; a silent picture may start now.
        this.video.muted = true;
        this.video.play().catch(() => undefined);
      }
    });
  }

  pause(): void { this.video.pause(); }
  seek(seconds: number): void { this.video.currentTime = seconds; }
  volume(v: number): void {
    this.video.volume = v;
    this.video.muted = v === 0;
  }
  mute(on: boolean): void { this.video.muted = on; }

  close(): void {
    this.off.abort();
    this.video.pause();
    this.video.srcObject = null;
    this.video.removeAttribute('src');
    this.video.load();
  }
}

export const LIVE_WIDTH = 1280;
export const LIVE_HEIGHT = 720;
/** 30 pictures a second. A timer, because in VR the page gets no animation frames. */
const LIVE_MS = 33;

/** Hands the pictures of a playing video to the room, for a screen in it. */
export class LivePainter {
  private readonly canvas = document.createElement('canvas');
  private readonly timer: ReturnType<typeof setInterval>;
  private busy = false;
  private last = -1;
  private sameFor = 0;

  constructor(private readonly video: HTMLVideoElement, private readonly show: (bitmap: ImageBitmap) => void) {
    this.canvas.width = LIVE_WIDTH;
    this.canvas.height = LIVE_HEIGHT;
    this.timer = setInterval(() => void this.paint(), LIVE_MS);
  }

  /** Public for specs. */
  async paint(): Promise<void> {
    const v = this.video;
    if (this.busy || v.readyState < 2 || !v.videoWidth) {
      return;
    }
    // A paused one now and then still, for a room that missed it.
    if (v.currentTime === this.last && ++this.sameFor % 30) {
      return;
    }
    this.last = v.currentTime;
    this.busy = true;
    try {
      const c = this.canvas.getContext('2d', { alpha: false })!;
      const scale = Math.min(LIVE_WIDTH / v.videoWidth, LIVE_HEIGHT / v.videoHeight);
      const [w, h] = [v.videoWidth * scale, v.videoHeight * scale];
      c.fillStyle = '#000';
      c.fillRect(0, 0, LIVE_WIDTH, LIVE_HEIGHT);
      c.drawImage(v, (LIVE_WIDTH - w) / 2, (LIVE_HEIGHT - h) / 2, w, h);
      this.show(await createImageBitmap(this.canvas));
    } catch { /* the next one */ } finally {
      this.busy = false;
    }
  }

  stop(): void {
    clearInterval(this.timer);
  }
}

/**
 * The CSS transform that lays a `w` x `h` box over the four `corners` (shares of
 * a `stageW` x `stageH` stage: top left, top right, bottom right, bottom left),
 * in perspective. Null when they make no sensible shape.
 */
export function overCorners(corners: readonly number[], w: number, h: number, stageW: number, stageH: number): string | null {
  if (corners.length !== 8 || !(w > 0 && h > 0 && stageW > 0 && stageH > 0)) {
    return null;
  }
  const [x0, y0, x1, y1, x2, y2, x3, y3] = corners.map((v, i) => v * (i % 2 ? stageH : stageW));
  const [dx1, dy1, dx2, dy2] = [x1 - x2, y1 - y2, x3 - x2, y3 - y2];
  const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1) {
    return null;
  }
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  const m = [
    (x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w,
    (x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0, k / h,
    0, 0, 1, 0,
    x0, y0, 0, 1,
  ];
  return m.every(Number.isFinite) ? `matrix3d(${m.map((v) => +v.toFixed(8)).join(',')})` : null;
}
