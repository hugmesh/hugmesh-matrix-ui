import {
  ChangeDetectionStrategy, Component, afterNextRender, ElementRef, HostListener, OnDestroy, computed, effect, inject, input, output,
  signal, untracked, viewChild,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatrixService } from '../matrix.service';
import { Chat3dPlacement, Chat3dSceneService } from './chat3d-scene.service';
import { ElementPlayer, LivePainter, TvPlayer, YoutubePlayer, overCorners } from './tv-player';
import { youtubeEmbedUrl, youtubeId } from './youtube';

/** A window that somebody shows on a screen in the room. */
export interface SharedWindow { surfaceId: string; stream: MediaStream; label: string; mine: boolean }

/** What is on: where, and how it plays. */
interface Playing {
  key: string;
  surfaceId: string;
  label: string;
  kind: 'youtube' | 'video' | 'window';
  src: SafeResourceUrl | null;
  startedAt: number;
  /** How far into it it began, for a video that is still loading. */
  from: number;
}

/** LIMIT: largest chat video that the room loads (bytes). */
export const MAX_ROOM_VIDEO_BYTES = 200 * 1024 * 1024;
/** A chat video starts by itself for whoever comes in this soon after. */
const JOIN_WITHIN_MS = 3 * 60 * 60 * 1000;
/** The size a player is laid out in before it is fitted onto the screen. */
const BOX_W = 960;
const BOX_H = 540;

/**
 * What plays on the screens in the room, with its controls.
 *
 * A video of the chat and a shared window are drawn in the room itself, so they
 * are there in VR too. YouTube only lets a video play in its own player, which
 * is part of this page: it is laid exactly over the screen in the room. In VR no
 * page is visible, so there you hear it and see its still. Nothing is asked of
 * YouTube before the viewer presses Watch, and everybody joins at the same moment.
 */
@Component({
  selector: 'hug-chat3d-video',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './room-video.component.html',
  styleUrl: './room-video.component.scss',
})
export class RoomVideoComponent implements OnDestroy {
  private readonly matrix = inject(MatrixService);
  private readonly scene = inject(Chat3dSceneService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly roomId = input.required<string>();
  readonly placed = input<Chat3dPlacement[]>([]);
  /** Where the watched screen is in the picture ([] = out of sight). */
  readonly corners = input<readonly number[]>([]);
  readonly vr = input(false);
  /** Whether I may take things down for everybody. */
  readonly mayPlace = input(false);
  readonly shared = input<SharedWindow | null>(null);

  /** Have the room look at a screen ('' = none), close up or from where I am. */
  readonly watching = output<{ surfaceId: string; closeUp: boolean }>();
  /** A screen begins to show moving pictures, or stops. */
  readonly live = output<{ surfaceId: string; on: boolean }>();
  readonly picture = output<{ surfaceId: string; bitmap: ImageBitmap }>();
  readonly stopShare = output<void>();

  readonly over = viewChild.required<ElementRef<HTMLElement>>('over');
  readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('youtube');
  readonly element = viewChild<ElementRef<HTMLVideoElement>>('film');

  readonly films = computed(() => this.placed().filter((p) => p.kind === 'youtube' || p.kind === 'video'));
  readonly playing = signal<Playing | null>(null);
  readonly player = signal<TvPlayer | null>(null);
  readonly state = computed(() => this.player()?.state() ?? null);
  readonly closeUp = signal(false);
  readonly note = signal('');
  readonly loading = signal(false);
  /** Said out loud when something has to be asked first. */
  readonly problem = computed(() => this.player()?.problem() || this.note());
  readonly waiting = computed(() => this.films().filter((f) => this.key(f) !== this.playing()?.key));

  private readonly size = signal({ w: 0, h: 0 });
  private readonly watchSize = new ResizeObserver(([e]) => this.size.set({ w: e.contentRect.width, h: e.contentRect.height }));
  /** How YouTube's player lies over the screen, or null for the small one in the corner. */
  readonly fitted = computed(() => overCorners(this.corners(), BOX_W, BOX_H, this.size().w, this.size().h));

  private painter: LivePainter | null = null;
  private url = '';
  /** Films that started by themselves once, or that the viewer stopped. */
  private readonly offered = new Set<string>();
  private turn = 0;

  constructor() {
    afterNextRender(() => this.watchSize.observe(this.over().nativeElement));
    // Taken down for everybody: the player goes too. Something new: it starts,
    // when that asks nothing of anybody else's server.
    effect(() => {
      const films = this.films();
      untracked(() => {
        const now = this.playing();
        if (now && now.kind !== 'window' && !films.some((f) => this.key(f) === now.key)) {
          this.stop();
        }
        const fresh = films.find((f) => f.kind === 'video' && f.startedAt && Date.now() - f.startedAt < JOIN_WITHIN_MS
          && !this.offered.has(this.key(f)));
        if (fresh && !this.playing()) {
          void this.watch(fresh, false, false);
        }
      });
    });
    effect(() => {
      const shared = this.shared();
      untracked(() => {
        const now = this.playing();
        if (shared && now?.key !== shared.stream.id) {
          this.begin({
            key: shared.stream.id, surfaceId: shared.surfaceId, label: shared.label, kind: 'window', src: null, startedAt: 0, from: 0,
          }, false);
        } else if (!shared && now?.kind === 'window') {
          this.stop();
        }
      });
    });
    effect(() => {
      const [now, frame, film] = [this.playing(), this.frame(), this.element()];
      untracked(() => this.connect(now, frame?.nativeElement, film?.nativeElement));
    });
  }

  ngOnDestroy(): void {
    this.watchSize.disconnect();
    this.release();
  }

  key(p: Chat3dPlacement): string {
    return `${p.surfaceId}|${p.eventId}|${p.startedAt ?? ''}`;
  }

  /** A click on a screen in the room. One that plays comes closer, and then (or
   *  in VR, where nothing else can be pressed) pauses and goes on. */
  activate(p: Chat3dPlacement): void {
    const now = this.playing();
    if (now?.surfaceId === p.surfaceId) {
      if (this.vr() || this.closeUp()) {
        this.toggle();
      } else {
        this.look(true);
      }
    } else if (p.kind === 'youtube' || p.kind === 'video') {
      void this.watch(p);
    }
  }

  async watch(p: Chat3dPlacement, fromStart = false, closeUp = true): Promise<void> {
    const turn = ++this.turn;
    this.note.set('');
    this.offered.add(this.key(p));
    const event = await this.matrix.getEvent(this.roomId(), p.eventId).catch(() => null);
    if (turn !== this.turn) {
      return;
    }
    const at = fromStart || !p.startedAt ? 0 : Math.max(0, (Date.now() - p.startedAt) / 1000);
    const about = { key: this.key(p), surfaceId: p.surfaceId, label: p.label, startedAt: p.startedAt ?? 0, from: at };
    if (p.kind === 'video') {
      const mxc = event && !event.redacted && typeof event.content?.url === 'string' ? event.content.url : '';
      this.loading.set(true);
      const bytes = mxc.startsWith('mxc://')
        ? await this.matrix.fetchMediaBytes(mxc, { maxBytes: MAX_ROOM_VIDEO_BYTES }).catch(() => null) : null;
      this.loading.set(false);
      if (turn !== this.turn) {
        return;
      }
      if (!bytes) {
        this.note.set('That video could not be loaded: it is gone from the chat, or larger than 200 MB.');
        return;
      }
      const type = event?.content?.info?.mimetype;
      const url = URL.createObjectURL(new Blob([bytes], { type: /^video\/[\w.+-]+$/.test(type) ? type : 'video/mp4' }));
      this.begin({ ...about, kind: 'video', src: null }, closeUp, url);
      return;
    }
    const id = event && !event.redacted ? youtubeId(event.body) : null;
    if (!id) {
      this.note.set('That video is no longer in the chat.');
      return;
    }
    this.begin({
      ...about, kind: 'youtube',
      // The id is eleven letters or digits, so nothing a member writes can lead
      // the frame anywhere else.
      src: this.sanitizer.bypassSecurityTrustResourceUrl(youtubeEmbedUrl(id, at, location.origin)),
    }, closeUp);
  }

  toggle(): void {
    if (this.state()?.playing) {
      this.player()?.pause();
    } else {
      this.player()?.play();
    }
  }

  skip(seconds: number): void {
    const s = this.state();
    if (s) {
      this.player()!.seek(Math.max(0, Math.min(s.duration || Infinity, s.time + seconds)));
    }
  }

  /** Where the slider is held, so that the running video does not pull it away. */
  readonly held = signal<number | null>(null);

  hold(ev: Event): void {
    this.held.set(Number((ev.target as HTMLInputElement).value));
  }

  seekTo(ev: Event): void {
    this.player()?.seek(Number((ev.target as HTMLInputElement).value));
    this.held.set(null);
  }

  setVolume(ev: Event): void {
    this.player()?.volume(Number((ev.target as HTMLInputElement).value));
  }

  /** To where the others are. */
  inStep(): void {
    const now = this.playing();
    if (now?.startedAt) {
      this.player()?.seek((Date.now() - now.startedAt) / 1000);
      this.player()?.play();
    }
  }

  look(closeUp: boolean): void {
    this.closeUp.set(closeUp);
    this.watching.emit({ surfaceId: this.playing()?.surfaceId ?? '', closeUp });
  }

  fullScreen(): void {
    const el = this.frame()?.nativeElement ?? this.element()?.nativeElement;
    void el?.requestFullscreen?.().catch(() => undefined);
  }

  /** Escape leaves the film, as it leaves everything else. */
  @HostListener('document:keydown.escape')
  escape(): void {
    if (this.playing() && !document.fullscreenElement) {
      this.close();
    }
  }

  /** Stop it for me; the others watch on. */
  close(): void {
    if (this.playing()?.kind === 'window' && this.shared()?.mine) {
      this.stopShare.emit();
    }
    this.stop();
  }

  async takeDown(surfaceId: string): Promise<void> {
    this.note.set('');
    const placements = (await this.scene.getSceneState(this.roomId()))?.placements ?? [];
    const ok = await this.scene.setSceneState(this.roomId(), { placements: placements.filter((p) => p.surfaceId !== surfaceId) });
    if (!ok) {
      this.note.set('It could not be taken down: the room did not allow it.');
    } else if (this.playing()?.surfaceId === surfaceId) {
      this.stop();
    }
  }

  clock(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds || 0));
    const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
    return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
  }

  private begin(next: Playing, closeUp: boolean, url = ''): void {
    if (next.kind !== 'window' && !this.films().some((f) => this.key(f) === next.key)) {
      URL.revokeObjectURL(url); // taken down while it was loading
      return;
    }
    this.release();
    this.url = url;
    this.playing.set(next);
    this.look(closeUp);
  }

  private stop(): void {
    this.turn++;
    this.loading.set(false);
    if (this.playing()) {
      this.release();
      this.playing.set(null);
      this.look(false);
    }
  }

  private release(): void {
    this.painter?.stop();
    this.painter = null;
    this.player()?.close();
    this.player.set(null);
    const now = this.playing();
    if (now && now.kind !== 'youtube') {
      this.live.emit({ surfaceId: now.surfaceId, on: false });
    }
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = '';
    }
  }

  /** The player's element is on the page now. */
  private connect(now: Playing | null, frame?: HTMLIFrameElement, film?: HTMLVideoElement): void {
    if (!now || this.player()) {
      return;
    }
    if (now.kind === 'youtube') {
      if (frame) {
        this.player.set(new YoutubePlayer(() => frame.contentWindow));
      }
      return;
    }
    if (!film) {
      return;
    }
    const player = new ElementPlayer(film, now.kind === 'window');
    this.player.set(player);
    if (now.kind === 'window') {
      film.srcObject = this.shared()?.stream ?? null;
      film.muted = this.shared()?.mine === true; // I hear it already
    } else {
      film.src = this.url;
      film.addEventListener('loadedmetadata', () => {
        if (now.from >= film.duration) {
          return; // it was over before I came: the first picture, ready to play
        }
        film.currentTime = now.from;
        player.play();
      }, { once: true });
    }
    if (now.kind === 'window') {
      player.play();
    }
    this.live.emit({ surfaceId: now.surfaceId, on: true });
    this.painter = new LivePainter(film, (bitmap) => this.picture.emit({ surfaceId: now.surfaceId, bitmap }));
  }
}
