import { Component, computed, input } from '@angular/core';
import { FaceBox, FacedPicture } from '../util/face-map';

export interface Ellipse { cx: number; cy: number; rx: number; ry: number }

/** The mouth to draw at one openness, in units of the picture's height. */
export interface MouthShape { rim: Ellipse; inside: Ellipse; tongue: Ellipse }

/** Below this the picture's own closed mouth shows. */
const MIN_OPENNESS = 0.05;

/**
 * An open mouth where the picture's own mouth is. The upper lip stays where it
 * was drawn and the opening grows down from it. Null while the mouth is shut.
 * The Godot games draw the same shape (talking_plate.gdshader).
 */
export function mouthShape(picture: FacedPicture, openness: number): MouthShape | null {
  if (!(openness > MIN_OPENNESS)) {
    return null;
  }
  const open = Math.min(1, openness);
  const { x, y, w, h } = scaled(picture.face.mouth, picture.aspect);
  const drop = Math.max(open * w * 0.52, h * 0.9);
  const cx = x + w / 2;
  const cy = y + h * 0.35 + drop * 0.42;
  const rx = w * (0.44 - 0.08 * open);
  const ry = drop / 2;
  const rim = w * 0.045;
  return {
    rim: { cx, cy, rx: rx + rim, ry: ry + rim },
    inside: { cx, cy, rx, ry },
    tongue: { cx, cy: cy + ry * 0.45, rx: rx * 0.62, ry: ry * 0.5 },
  };
}

/** A box in units of the picture's height, so circles stay round. */
function scaled([x, y, w, h]: FaceBox, aspect: number) {
  return { x: x * aspect, y, w: w * aspect, h };
}

/**
 * The moving face of a flat character: an opening mouth and blinking lids, drawn
 * as our own SVG over the character's `<img>` (never injected into it, so the
 * `<img>` stays the script-inert boundary). It fills the same box as the image
 * and is fitted the same way (`contain`), so the note's fractions land on it.
 *
 * Decorative. Under reduced motion the audio drive reports 0 and the blink
 * animation is off, so the face stays still.
 */
@Component({
  selector: 'hug-mouth-overlay',
  standalone: true,
  template: `
    @if (picture(); as p) {
      @if (lids().length) {
        <svg class="lids" data-testid="face-lids" aria-hidden="true" focusable="false"
             [attr.viewBox]="viewBox()" [style.mask-image]="mask()"
             [style.animation-delay]="blinkDelay">
          @for (lid of lids(); track $index) {
            <ellipse [attr.cx]="lid.cx" [attr.cy]="lid.cy" [attr.rx]="lid.rx" [attr.ry]="lid.ry"
                     [attr.fill]="p.face.skin" />
            <path [attr.d]="lid.lash" fill="none" [attr.stroke]="p.face.line"
                  [attr.stroke-width]="lid.ry * 0.18" stroke-linecap="round" />
          }
        </svg>
      }
      <svg class="mouth-overlay" data-testid="mouth-overlay" aria-hidden="true" focusable="false"
           [attr.viewBox]="viewBox()" [style.mask-image]="mask()">
        @if (mouth(); as m) {
          <ellipse [attr.cx]="m.rim.cx" [attr.cy]="m.rim.cy" [attr.rx]="m.rim.rx" [attr.ry]="m.rim.ry"
                   [attr.fill]="p.face.line" />
          <ellipse data-testid="mouth-shape" fill="#3d080f"
                   [attr.cx]="m.inside.cx" [attr.cy]="m.inside.cy" [attr.rx]="m.inside.rx" [attr.ry]="m.inside.ry" />
          <ellipse fill="#cc4d57"
                   [attr.cx]="m.tongue.cx" [attr.cy]="m.tongue.cy" [attr.rx]="m.tongue.rx" [attr.ry]="m.tongue.ry" />
        }
      </svg>
    }
  `,
  styles: `
    :host { position: absolute; inset: 0; pointer-events: none; display: block; }
    /* Cut to the character's own outline: on a turned head the far corner of an
       open mouth would stick out past the snout. */
    svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block;
      mask-size: contain; mask-position: center; mask-repeat: no-repeat; }
    .lids { opacity: 0; animation: blink 4.7s infinite; }
    @keyframes blink { 0%, 95.5% { opacity: 0; } 96.5%, 99% { opacity: 1; } 100% { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .lids { animation: none; } }
  `,
})
export class MouthOverlayComponent {
  /** Where the face is; null draws nothing (a guessed mouth looks worse than none). */
  readonly picture = input<FacedPicture | null>(null);
  /** The picture's own URL: the face is cut to its outline. */
  readonly src = input('');
  /** Live mouth openness 0..1 (RMS-derived; see vn/voice/openness.ts). */
  readonly openness = input(0);

  /** Two characters side by side must not blink in step. */
  readonly blinkDelay = `-${(Math.random() * 4.7).toFixed(2)}s`;
  readonly viewBox = computed(() => `0 0 ${this.picture()?.aspect ?? 1} 1`);
  readonly mask = computed(() => /^blob:[^"')\\]+$/.test(this.src()) ? `url("${this.src()}")` : null);
  readonly mouth = computed(() => {
    const picture = this.picture();
    return picture && mouthShape(picture, this.openness());
  });
  readonly lids = computed(() => {
    const picture = this.picture();
    if (!picture?.face.skin) {
      return [];
    }
    return picture.face.eyes.map(eye => {
      const { x, y, w, h } = scaled(eye, picture.aspect);
      const [cx, cy, rx, ry] = [x + w / 2, y + h / 2, w * 0.58, h * 0.6];
      return { cx, cy, rx, ry, lash: `M${x} ${cy} Q${cx} ${cy + h * 0.32} ${x + w} ${cy}` };
    });
  });
}
