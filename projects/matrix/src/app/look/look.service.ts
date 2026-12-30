import { ComponentRef, EnvironmentInjector, Injectable, createComponent, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { LookStylesComponent } from './look-styles.component';

/** Same-origin by default; mirrors UserBffService's __HUG_BFF_URL__ override hook. */
const BFF: string = (globalThis as any).__HUG_BFF_URL__ ?? '';

/* ──────────────────────────────────────────────────────────────────────────
 * The member's general LOOK for the Matrix remote (hugmesh-generator#1582): the
 * Mastodon appearance panel's theme, accent, light/dark/auto, density, font
 * (incl. dyslexia-friendly), text size, high contrast and reduced motion, ported
 * here with the SAME vocabulary (hugmesh-mastodon-ui PreferencesService).
 *
 * Order of precedence: built-in default < the admin's default for the member's
 * domain < the member's own choices. Choices are applied to the remote's routed
 * shell hosts (LookRootDirective) as `data-hugm-look-*` attributes, which
 * look-rules.scss maps to custom properties. Never to <body>.
 *
 * Matrix's chat look (presets, bubble colours) stays its own personal layer in
 * ChatThemeService; this service never touches it.
 * ────────────────────────────────────────────────────────────────────────── */

export type LookTheme = 'hug-neon' | 'pastel-rose' | 'pastel-sky' | 'pastel-mint' | 'mono';
export type LookAccent = 'neon' | 'rose' | 'lavender' | 'sky' | 'mint' | 'peach';
export type LookMode = 'auto' | 'light' | 'dark';
export type LookDensity = 'comfortable' | 'compact';
export type LookFont = 'system' | 'serif' | 'mono' | 'dyslexic';
export type LookTextSize = 'sm' | 'md' | 'lg' | 'xl';

export interface LookPreferences {
  theme: LookTheme;
  accent: LookAccent;
  appearance: LookMode;
  density: LookDensity;
  font: LookFont;
  textSize: LookTextSize;
  highContrast: boolean;
  reducedMotion: boolean;
}

/** Every allowed value per field: the ONLY values that may reach an attribute,
 *  localStorage or the wire. Mirrors the Matrix keys in hugmesh-user-bff-api. */
export const LOOK_VALUES: { readonly [K in keyof LookPreferences]: readonly LookPreferences[K][] } = {
  theme: ['hug-neon', 'pastel-rose', 'pastel-sky', 'pastel-mint', 'mono'],
  accent: ['neon', 'rose', 'lavender', 'sky', 'mint', 'peach'],
  appearance: ['auto', 'light', 'dark'],
  density: ['comfortable', 'compact'],
  font: ['system', 'serif', 'mono', 'dyslexic'],
  textSize: ['sm', 'md', 'lg', 'xl'],
  highContrast: [true, false],
  reducedMotion: [true, false],
};

export const LOOK_FIELDS = Object.keys(LOOK_VALUES) as (keyof LookPreferences)[];
const BOOLEAN_FIELDS: ReadonlySet<keyof LookPreferences> = new Set(['highContrast', 'reducedMotion']);

/** Today's Matrix look: every rule in look-rules.scss is a no-op at these values. */
export const LOOK_BUILTIN_DEFAULT: LookPreferences = {
  theme: 'hug-neon',
  accent: 'neon',
  appearance: 'dark',
  density: 'comfortable',
  font: 'system',
  textSize: 'md',
  highContrast: false,
  reducedMotion: false,
};

export const LOOK_STORAGE_KEY = 'hug.matrix.look.v1';
export const LOOK_ORG_DEFAULT_KEY = 'hug.matrix.look.orgdefault.v1';

const USER_PREFS_PATH = '/bff/user/preferences';
/** user-bff serves the admin's default for the member's own domain (admin-bff's own
 *  member read has no front-gateway route). */
const ORG_DEFAULT_READ_PATH = '/bff/user/appearance/defaults/matrix';
const ORG_DEFAULT_WRITE_PATH = '/bff/admin/matrix/appearance-default';

/** The durable /bff/user/preferences key for a field. */
export function lookKeyFor(field: keyof LookPreferences): string {
  return `matrix.appearance.${field}`;
}

const TEXT_SCALE: Record<LookTextSize, string> = { sm: '0.9375', md: '1', lg: '1.125', xl: '1.25' };

/** The attribute each field is stamped as (booleans: 'on' or absent). */
const LOOK_ATTR: Record<keyof LookPreferences, string> = {
  theme: 'data-hugm-look-theme',
  accent: 'data-hugm-look-accent',
  appearance: 'data-hugm-look-mode',
  density: 'data-hugm-look-density',
  font: 'data-hugm-look-font',
  textSize: 'data-hugm-look-text',
  highContrast: 'data-hugm-look-contrast',
  reducedMotion: 'data-hugm-look-motion',
};

/** Is {@code value} an allowed value for {@code field}? (Strings from storage/the wire.) */
export function isLookValue<K extends keyof LookPreferences>(field: K, value: unknown): value is LookPreferences[K] {
  return (LOOK_VALUES[field] as readonly unknown[]).includes(value);
}

/** Keep only the known fields with allowed values; booleans may arrive as 'true'/'false'. */
export function sanitizeLook(raw: unknown): Partial<LookPreferences> {
  const out: Partial<LookPreferences> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const field of LOOK_FIELDS) {
    let v = r[field];
    if (BOOLEAN_FIELDS.has(field) && typeof v === 'string') v = v === 'true' ? true : v === 'false' ? false : v;
    if (isLookValue(field, v)) (out as Record<string, unknown>)[field] = v;
  }
  return out;
}

/** The single applied-change event the panel announces. */
export interface LookChange {
  key: keyof LookPreferences;
  value: LookPreferences[keyof LookPreferences];
}

@Injectable({ providedIn: 'root' })
export class LookService {
  /** Optional so a component test without HTTP still renders: no client = no sync. */
  private readonly http = inject(HttpClient, { optional: true });
  private readonly environment = inject(EnvironmentInjector);
  private readonly roots = new Set<HTMLElement>();
  /** Kept for the service's lifetime: creating it puts the look rules in the document. */
  private styles?: ComponentRef<LookStylesComponent>;
  private customised = false;
  private current: LookPreferences = this.resolveInitial();
  private synced = false;

  /** The look in effect. */
  readonly prefs = signal<LookPreferences>({ ...this.current });
  /** Set when a save did not reach the server (the change still applied here). */
  readonly syncError = signal<string | null>(null);

  constructor() {
    // The OS asks for less motion / more contrast: honour it until the member chooses.
    if (!this.customised && typeof window !== 'undefined' && window.matchMedia) {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) this.current.reducedMotion = true;
      if (window.matchMedia('(prefers-contrast: more)').matches) this.current.highContrast = true;
      this.prefs.set({ ...this.current });
    }
  }

  /** Register a routed shell host. The current look applies at once; the first
   *  registration also starts the server sync (never blocking first paint). */
  registerRoot(el: HTMLElement): void {
    this.ensureStyles();
    this.roots.add(el);
    this.applyTo(el);
    if (!this.synced && this.http) {
      this.synced = true;
      void this.syncFromServer();
    }
  }

  unregisterRoot(el: HTMLElement): void {
    this.roots.delete(el);
  }

  snapshot(): LookPreferences {
    return { ...this.current };
  }

  isCustomised(): boolean {
    return this.customised;
  }

  /** Set ONE field: apply and save locally at once, then save to the account in the
   *  background; a failed save sets {@link syncError} (never silently dropped). */
  set<K extends keyof LookPreferences>(key: K, value: LookPreferences[K]): void {
    if (!isLookValue(key, value) || this.current[key] === value) return;
    this.current = { ...this.current, [key]: value };
    this.customised = true;
    this.commit(true);
    this.pushUserPref(key, value);
  }

  /** Drop the member's own choices: the admin's (then the built-in) default applies. Each
   *  durable key is reset to the default value, so other devices follow too. */
  resetToDefault(): void {
    try {
      localStorage.removeItem(LOOK_STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    const before = this.current;
    this.customised = false;
    this.current = this.resolveDefault();
    this.commit(false);
    for (const field of LOOK_FIELDS) {
      if (before[field] !== this.current[field]) this.pushUserPref(field, this.current[field]);
    }
  }

  /** The default a member who has not chosen inherits. */
  orgDefault(): LookPreferences {
    return this.resolveDefault();
  }

  /** ADMIN: make {@code next} the default for everyone on this domain. Applies and caches
   *  here at once; admin-bff enforces the role and the domain (callers gate on isAdmin). */
  setOrgDefault(next: LookPreferences): void {
    const clean: LookPreferences = { ...LOOK_BUILTIN_DEFAULT, ...sanitizeLook(next) };
    try {
      localStorage.setItem(LOOK_ORG_DEFAULT_KEY, JSON.stringify(clean));
    } catch {
      /* storage unavailable */
    }
    if (!this.customised) {
      this.current = { ...clean };
      this.commit(false);
    }
    if (!this.http) return;
    firstValueFrom(this.http.put(`${BFF}${ORG_DEFAULT_WRITE_PATH}`, { prefs: clean }, { withCredentials: true }))
      .then(() => this.syncError.set(null))
      .catch(() => this.syncError.set('Could not save the default for everyone. It only applied in this browser.'));
  }

  // ── internals ────────────────────────────────────────────────────────────

  /** Put the look rules in the document once. A detached LookStylesComponent is enough: its
   *  no-encapsulation styles are added to <head> when it is created, and it is never
   *  destroyed, so the rules stay while any Matrix screen can use them. */
  private ensureStyles(): void {
    if (this.styles || typeof document === 'undefined') return;
    this.styles = createComponent(LookStylesComponent, { environmentInjector: this.environment });
  }

  private async syncFromServer(): Promise<void> {
    await this.loadUserPrefs();
    if (!this.customised) await this.loadOrgDefault();
  }

  private async loadUserPrefs(): Promise<void> {
    if (!this.http) return;
    try {
      const raw = await firstValueFrom(
        this.http.get<Record<string, string>>(`${BFF}${USER_PREFS_PATH}`, { withCredentials: true }),
      );
      const fromServer: Record<string, unknown> = {};
      for (const field of LOOK_FIELDS) {
        const v = raw?.[lookKeyFor(field)];
        if (v !== undefined) fromServer[field] = v;
      }
      const clean = sanitizeLook(fromServer);
      if (Object.keys(clean).length === 0) return;
      // The account wins over this browser's cache: choices follow the member.
      this.current = { ...this.current, ...clean };
      this.customised = true;
      this.commit(true);
    } catch {
      /* offline / signed out: the local look stays */
    }
  }

  private async loadOrgDefault(): Promise<void> {
    if (!this.http) return;
    try {
      const raw = await firstValueFrom(this.http.get<unknown>(`${BFF}${ORG_DEFAULT_READ_PATH}`, { withCredentials: true }));
      const clean = sanitizeLook(raw);
      if (this.customised) return; // a member choice landed meanwhile
      const next: LookPreferences = { ...LOOK_BUILTIN_DEFAULT, ...clean };
      try {
        if (Object.keys(clean).length === 0) localStorage.removeItem(LOOK_ORG_DEFAULT_KEY);
        else localStorage.setItem(LOOK_ORG_DEFAULT_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      // Keep the OS-requested motion/contrast unless the admin set them.
      if (clean.reducedMotion === undefined) next.reducedMotion = this.current.reducedMotion;
      if (clean.highContrast === undefined) next.highContrast = this.current.highContrast;
      this.current = next;
      this.commit(false);
    } catch {
      /* no default reachable: the cached or built-in default stays */
    }
  }

  private pushUserPref<K extends keyof LookPreferences>(key: K, value: LookPreferences[K]): void {
    if (!this.http) return;
    const body = { key: lookKeyFor(key), value: BOOLEAN_FIELDS.has(key) ? String(value) : value };
    firstValueFrom(this.http.put(`${BFF}${USER_PREFS_PATH}`, body, { withCredentials: true }))
      .then(() => this.syncError.set(null))
      .catch(() =>
        this.syncError.set('Could not save that to your account. It applied here but may not follow you to another device.'),
      );
  }

  private commit(persistUser: boolean): void {
    if (persistUser) {
      try {
        localStorage.setItem(LOOK_STORAGE_KEY, JSON.stringify(this.current));
      } catch {
        /* storage unavailable */
      }
    }
    this.prefs.set({ ...this.current });
    for (const el of this.roots) this.applyTo(el);
  }

  private applyTo(el: HTMLElement): void {
    el.setAttribute('data-hugm-look', '');
    for (const field of LOOK_FIELDS) {
      const attr = LOOK_ATTR[field];
      const v = this.current[field];
      if (typeof v === 'boolean') {
        if (v) el.setAttribute(attr, 'on');
        else el.removeAttribute(attr);
      } else {
        el.setAttribute(attr, v);
      }
    }
    el.style.setProperty('--hugm-text-scale', TEXT_SCALE[this.current.textSize]);
  }

  private resolveInitial(): LookPreferences {
    const own = this.readLocal(LOOK_STORAGE_KEY);
    this.customised = own !== null;
    return { ...this.resolveDefault(), ...(own ?? {}) };
  }

  private resolveDefault(): LookPreferences {
    return { ...LOOK_BUILTIN_DEFAULT, ...(this.readLocal(LOOK_ORG_DEFAULT_KEY) ?? {}) };
  }

  private readLocal(key: string): Partial<LookPreferences> | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? sanitizeLook(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }
}
