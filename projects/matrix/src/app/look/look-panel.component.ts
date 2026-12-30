import { Component, computed, effect, inject, signal } from '@angular/core';
import { SessionService } from '../session.service';
import {
  LOOK_VALUES,
  LookAccent,
  LookDensity,
  LookFont,
  LookMode,
  LookPreferences,
  LookService,
  LookTextSize,
  LookTheme,
} from './look.service';

interface Option<T> {
  value: T;
  label: string;
}

/** The choice groups the panel renders, in order (the boolean switches follow). */
type ChoiceField = Exclude<keyof LookPreferences, 'highContrast' | 'reducedMotion'>;

/**
 * The "Look" section of Matrix settings (hugmesh-generator#1582): the Mastodon appearance
 * panel's general options, ported. Every member can set their own look; an admin can also save
 * the current look as the default for everyone on their domain (admin-bff enforces the role).
 * Each option is a real radio group with a visible legend; every applied change, and any save
 * that did not reach the server, is announced in a polite live region.
 */
@Component({
  selector: 'hug-matrix-look-panel',
  standalone: true,
  templateUrl: './look-panel.component.html',
  styleUrl: './look-panel.component.scss',
})
export class LookPanelComponent {
  private readonly look = inject(LookService);
  private readonly session = inject(SessionService);

  readonly prefs = this.look.prefs;
  readonly isAdmin = this.session.isAdmin;
  readonly announcement = signal('');
  readonly customised = computed(() => {
    this.prefs();
    return this.look.isCustomised();
  });

  readonly groups: { field: ChoiceField; legend: string; help: string; options: Option<string>[] }[] = [
    {
      field: 'theme',
      legend: 'Theme',
      help: 'The colour of borders, buttons and highlights around the chat.',
      options: this.opts('theme', {
        'hug-neon': 'Hug Neon', 'pastel-rose': 'Pastel Rose', 'pastel-sky': 'Pastel Sky',
        'pastel-mint': 'Pastel Mint', mono: 'Monochrome',
      }),
    },
    {
      field: 'accent',
      legend: 'Accent',
      help: 'The colour of highlighted labels, such as a button you point at.',
      options: this.opts('accent', {
        neon: 'Neon', rose: 'Rose', lavender: 'Lavender', sky: 'Sky', mint: 'Mint', peach: 'Peach',
      }),
    },
    {
      field: 'appearance',
      legend: 'Light or dark',
      help: 'Auto follows your device. Your chat preset below keeps its own colours.',
      options: this.opts('appearance', { auto: 'Auto (device)', light: 'Light', dark: 'Dark' }),
    },
    {
      field: 'density',
      legend: 'Density',
      help: 'Compact fits more rooms and members on screen.',
      options: this.opts('density', { comfortable: 'Comfortable', compact: 'Compact' }),
    },
    {
      field: 'font',
      legend: 'Font',
      help: 'Dyslexia-friendly uses open letter shapes and a little more spacing.',
      options: this.opts('font', { system: 'System', serif: 'Serif', mono: 'Monospace', dyslexic: 'Dyslexia-friendly' }),
    },
    {
      field: 'textSize',
      legend: 'Text size',
      help: 'Makes all text in Matrix smaller or larger.',
      options: this.opts('textSize', { sm: 'Small', md: 'Medium', lg: 'Large', xl: 'Extra large' }),
    },
  ];

  constructor() {
    // A save that did not reach the server is never silent.
    effect(() => {
      const err = this.look.syncError();
      if (err) this.announce(err);
    });
  }

  private opts<K extends ChoiceField>(field: K, labels: Record<LookPreferences[K], string>): Option<string>[] {
    return (LOOK_VALUES[field] as readonly LookPreferences[K][]).map((value) => ({ value, label: labels[value] }));
  }

  value(field: keyof LookPreferences): LookPreferences[keyof LookPreferences] {
    return this.prefs()[field];
  }

  choose(field: ChoiceField, value: string, label: string, legend: string): void {
    // The radio values come from LOOK_VALUES; the service re-checks before applying.
    this.look.set(field, value as LookTheme & LookAccent & LookMode & LookDensity & LookFont & LookTextSize);
    this.announce(`${legend}: ${label}. Applied.`);
  }

  setHighContrast(on: boolean): void {
    this.look.set('highContrast', on);
    this.announce(`High contrast ${on ? 'on' : 'off'}. Applied.`);
  }

  setReducedMotion(on: boolean): void {
    this.look.set('reducedMotion', on);
    this.announce(`Reduced motion ${on ? 'on' : 'off'}. Applied.`);
  }

  reset(): void {
    this.look.resetToDefault();
    this.announce('Look reset to the default.');
  }

  saveForEveryone(): void {
    if (!this.session.isAdmin()) return; // defence in depth: the button only renders for admins
    this.look.setOrgDefault(this.look.snapshot());
    this.announce('Saved this look as the default for everyone on your domain.');
  }

  private announce(text: string): void {
    // Clear first so the same message read twice is announced twice.
    this.announcement.set('');
    setTimeout(() => this.announcement.set(text));
  }
}
