import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatrixService } from '../matrix.service';
import { Chat3dPlacement } from './chat3d-scene.service';
import { youtubeEmbedUrl, youtubeId } from './youtube';

/**
 * The YouTube videos on the room's surfaces, and the player for one of them.
 *
 * YouTube only lets a video play in its own player, inside the page, so the
 * surface in the room carries the still and the moving picture plays here. In
 * VR no page is visible: there you hear the video. Nothing is asked of YouTube
 * before the viewer presses Watch, and everybody joins at the same moment.
 */
@Component({
  selector: 'hug-chat3d-video',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './room-video.component.html',
  styleUrl: './room-video.component.scss',
})
export class RoomVideoComponent {
  private readonly matrix = inject(MatrixService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly roomId = input.required<string>();
  readonly placed = input<Chat3dPlacement[]>([]);
  /** What the viewer last clicked in the room: a click on a video plays it. */
  readonly activated = input<Chat3dPlacement | null>(null);

  readonly videos = computed(() => this.placed().filter((p) => p.kind === 'youtube'));
  readonly playing = signal<{ key: string; label: string; src: SafeResourceUrl } | null>(null);
  readonly note = signal('');

  constructor() {
    effect(() => {
      const clicked = this.activated();
      if (clicked?.kind === 'youtube') {
        untracked(() => void this.watch(clicked));
      }
    });
    // Taken down for everybody: the player goes too.
    effect(() => {
      const keys = this.videos().map((v) => this.key(v));
      if (this.playing() && !keys.includes(this.playing()!.key)) {
        this.playing.set(null);
      }
    });
  }

  key(p: Chat3dPlacement): string {
    return `${p.surfaceId}|${p.eventId}|${p.startedAt ?? ''}`;
  }

  async watch(p: Chat3dPlacement, fromStart = false): Promise<void> {
    this.note.set('');
    const event = await this.matrix.getEvent(this.roomId(), p.eventId).catch(() => null);
    const id = event && !event.redacted ? youtubeId(event.body) : null;
    if (!id) {
      this.note.set('That video is no longer in the chat.');
      return;
    }
    const seconds = fromStart || !p.startedAt ? 0 : (Date.now() - p.startedAt) / 1000;
    this.playing.set({
      key: this.key(p),
      label: p.label,
      // The id is eleven letters or digits, so nothing a member writes can lead
      // the frame anywhere else.
      src: this.sanitizer.bypassSecurityTrustResourceUrl(youtubeEmbedUrl(id, seconds)),
    });
  }

  close(): void {
    this.playing.set(null);
  }
}
