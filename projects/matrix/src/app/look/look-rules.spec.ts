import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LookRootDirective } from './look-root.directive';
import { LOOK_VALUES, LookService } from './look.service';
import { contrastRatio } from '../dark-panel-contrast.spec-util';

/**
 * The look rules reach a routed shell WITHOUT the remote's global stylesheet (the class of bug
 * hugmesh-mastodon-ui#47 fixed): the directive ships them beside the host, and a choice changes
 * a COMPUTED style inside it. Also measures every light-mode text colour (hugmesh-generator#1582).
 */
@Component({
  selector: 'hug-look-probe-host',
  standalone: true,
  hostDirectives: [LookRootDirective],
  template: `<p class="probe">text</p><div class="inner" hugLookRoot><p class="probe2">inner</p></div>`,
  imports: [LookRootDirective],
  styles: [`
    .probe, .probe2 {
      color: var(--hugm-text-strong, #e8e8e8);
      border: 1px solid var(--hugm-accent, #ffd700);
      font-size: calc(10px * var(--hugm-text-scale, 1));
      transition: color 1s;
    }
  `],
})
class ProbeHostComponent {}

type RGB = [number, number, number];
function rgb(css: string): RGB {
  const s = css.trim();
  if (s.startsWith('#')) {
    const h = s.slice(1);
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as RGB;
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`cannot parse colour "${css}"`);
  return m[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number) as RGB;
}

describe('look rules on a routed shell', () => {
  let look: LookService;
  let host: HTMLElement;
  let probe: HTMLElement;

  beforeEach(() => {
    localStorage.clear();
    // No HttpClient provided: the service applies locally and never syncs.
    TestBed.configureTestingModule({ imports: [ProbeHostComponent] });
    const fixture = TestBed.createComponent(ProbeHostComponent);
    fixture.detectChanges();
    look = TestBed.inject(LookService);
    host = fixture.nativeElement as HTMLElement;
    probe = host.querySelector('.probe') as HTMLElement;
  });

  afterEach(() => localStorage.clear());

  it('the default look changes nothing: every var falls back to today\'s value', () => {
    look.set('reducedMotion', false);
    look.set('highContrast', false);
    const cs = getComputedStyle(probe);
    expect(cs.color).toBe('rgb(232, 232, 232)');
    expect(cs.borderTopColor).toBe('rgb(255, 215, 0)');
    expect(cs.fontSize).toBe('10px');
  });

  it('a theme repaints the accent inside the shell', () => {
    look.set('theme', 'pastel-sky');
    expect(getComputedStyle(probe).borderTopColor).toBe('rgb(189, 224, 254)');
  });

  it('light mode flips the surface and the text inside the shell', () => {
    look.set('highContrast', false);
    look.set('appearance', 'light');
    expect(getComputedStyle(host).backgroundColor).toBe('rgb(244, 244, 248)');
    expect(getComputedStyle(probe).color).toBe('rgb(20, 20, 28)');
  });

  it('text size scales every calc()-sized label, and a nested root does not scale twice', () => {
    look.set('textSize', 'xl');
    expect(getComputedStyle(probe).fontSize).toBe('12.5px');
    expect(getComputedStyle(host.querySelector('.probe2') as HTMLElement).fontSize).toBe('12.5px');
  });

  it('reduced motion stops transitions inside the shell', () => {
    look.set('reducedMotion', true);
    expect(parseFloat(getComputedStyle(probe).transitionDuration)).toBeLessThan(0.001);
  });

  it('every light-mode text colour, for every theme and accent, holds 4.5:1 on the light surfaces', () => {
    look.set('highContrast', false);
    look.set('appearance', 'light');
    const surfaces = ['#ffffff', '#f4f4f8', '#e9e9f2'].map(rgb);
    const check = (label: string, value: string) => {
      for (const bg of surfaces) {
        expect(contrastRatio(rgb(value), bg)).withContext(`${label} ${value}`).toBeGreaterThanOrEqual(4.5);
      }
    };
    for (const theme of LOOK_VALUES.theme) {
      look.set('theme', theme);
      for (const accent of LOOK_VALUES.accent) {
        look.set('accent', accent);
        const cs = getComputedStyle(host);
        for (const v of ['--hugm-accent', '--hugm-accent-bright', '--hugm-text-strong', '--hugm-text-soft',
          '--hugm-text-faint', '--hugm-text-dim', '--hug-text', '--hug-text-muted']) {
          check(`${theme}/${accent} ${v}`, cs.getPropertyValue(v));
        }
      }
    }
  });

  it('high contrast in light mode makes the text black', () => {
    look.set('appearance', 'light');
    look.set('highContrast', true);
    expect(getComputedStyle(probe).color).toBe('rgb(0, 0, 0)');
  });
});
