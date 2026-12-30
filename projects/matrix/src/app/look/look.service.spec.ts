import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {
  LOOK_BUILTIN_DEFAULT,
  LOOK_FIELDS,
  LOOK_ORG_DEFAULT_KEY,
  LOOK_STORAGE_KEY,
  LookService,
  lookKeyFor,
  sanitizeLook,
} from './look.service';

/** Let the fire-and-forget server sync (two awaited GETs) move on. */
const tick = () => new Promise((res) => setTimeout(res));

describe('LookService (hugmesh-generator#1582)', () => {
  let http: HttpTestingController;
  let root: HTMLElement;

  function create(): LookService {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(LookService);
  }

  /** Register a root, answer the two boot GETs, and let them land. */
  async function boot(svc: LookService, userPrefs: Record<string, string> = {}, orgDefault: object = {}): Promise<void> {
    svc.registerRoot(root);
    http.expectOne('/bff/user/preferences').flush(userPrefs);
    await tick();
    const org = http.match('/bff/user/appearance/defaults/matrix');
    for (const req of org) req.flush(orgDefault);
    await tick();
  }

  beforeEach(() => {
    localStorage.clear();
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
    localStorage.clear();
  });

  it('maps every field to its matrix.appearance.* key', () => {
    expect(LOOK_FIELDS.map(lookKeyFor)).toEqual([
      'matrix.appearance.theme', 'matrix.appearance.accent', 'matrix.appearance.appearance',
      'matrix.appearance.density', 'matrix.appearance.font', 'matrix.appearance.textSize',
      'matrix.appearance.highContrast', 'matrix.appearance.reducedMotion',
    ]);
  });

  it('sanitizeLook keeps only known fields with allowed values, booleans from strings', () => {
    expect(sanitizeLook({
      theme: 'mono', accent: 'plaid', font: '<x>', textSize: 'xl', highContrast: 'true',
      reducedMotion: 'maybe', layout: 'multi', density: 'compact',
    })).toEqual({ theme: 'mono', textSize: 'xl', highContrast: true, density: 'compact' });
    expect(sanitizeLook(null)).toEqual({});
    expect(sanitizeLook(['mono'])).toEqual({});
  });

  it('stamps the built-in look on a registered root: today\'s look, scale 1', async () => {
    const svc = create();
    await boot(svc);
    expect(root.hasAttribute('data-hugm-look')).toBeTrue();
    expect(root.getAttribute('data-hugm-look-theme')).toBe(LOOK_BUILTIN_DEFAULT.theme);
    expect(root.getAttribute('data-hugm-look-mode')).toBe('dark');
    expect(root.style.getPropertyValue('--hugm-text-scale')).toBe('1');
    http.verify();
  });

  it('set() applies at once, keeps it in this browser, and saves it to the account', async () => {
    const svc = create();
    await boot(svc);
    svc.set('appearance', 'light');
    expect(root.getAttribute('data-hugm-look-mode')).toBe('light');
    expect(JSON.parse(localStorage.getItem(LOOK_STORAGE_KEY)!).appearance).toBe('light');
    const put = http.expectOne((r) => r.method === 'PUT' && r.url === '/bff/user/preferences');
    expect(put.request.body).toEqual({ key: 'matrix.appearance.appearance', value: 'light' });
    expect(put.request.withCredentials).toBeTrue();
    put.flush({});
    await tick();
    expect(svc.syncError()).toBeNull();
    expect(svc.isCustomised()).toBeTrue();
  });

  it('booleans go on the wire as "true"/"false" and as an on/absent attribute', async () => {
    const svc = create();
    await boot(svc);
    const startedOn = svc.snapshot().highContrast; // the device may already ask for contrast
    svc.set('highContrast', !startedOn);
    const put = http.expectOne((r) => r.method === 'PUT');
    expect(put.request.body).toEqual({ key: 'matrix.appearance.highContrast', value: String(!startedOn) });
    expect(root.getAttribute('data-hugm-look-contrast')).toBe(!startedOn ? 'on' : null);
    put.flush({});
  });

  it('text size sets the inline scale the components multiply by', async () => {
    const svc = create();
    await boot(svc);
    svc.set('textSize', 'xl');
    expect(root.style.getPropertyValue('--hugm-text-scale')).toBe('1.25');
    http.expectOne((r) => r.method === 'PUT').flush({});
  });

  it('refuses a value outside the vocabulary: nothing applied, nothing sent', async () => {
    const svc = create();
    await boot(svc);
    svc.set('theme', 'plaid' as never);
    expect(root.getAttribute('data-hugm-look-theme')).toBe('hug-neon');
    http.expectNone((r) => r.method === 'PUT');
  });

  it('a failed save still applies here and says so on syncError', async () => {
    const svc = create();
    await boot(svc);
    svc.set('font', 'dyslexic');
    http.expectOne((r) => r.method === 'PUT').flush('no', { status: 500, statusText: 'Server Error' });
    await tick();
    expect(root.getAttribute('data-hugm-look-font')).toBe('dyslexic');
    expect(svc.syncError()).toContain('may not follow you');
  });

  it('the account wins over this browser, and an account choice skips the domain default', async () => {
    localStorage.setItem(LOOK_STORAGE_KEY, JSON.stringify({ ...LOOK_BUILTIN_DEFAULT, theme: 'mono' }));
    const svc = create();
    svc.registerRoot(root);
    expect(root.getAttribute('data-hugm-look-theme')).withContext('local copy first, no flash').toBe('mono');
    http.expectOne('/bff/user/preferences').flush({ 'matrix.appearance.theme': 'pastel-sky', 'mastodon.appearance.theme': 'mono' });
    await tick();
    expect(root.getAttribute('data-hugm-look-theme')).toBe('pastel-sky');
    http.expectNone('/bff/user/appearance/defaults/matrix');
  });

  it('a member who has not chosen gets the admin default for their domain, cached for next time', async () => {
    const svc = create();
    await boot(svc, {}, { theme: 'pastel-mint', textSize: 'lg', layout: 'multi' });
    expect(root.getAttribute('data-hugm-look-theme')).toBe('pastel-mint');
    expect(root.style.getPropertyValue('--hugm-text-scale')).toBe('1.125');
    expect(svc.isCustomised()).toBeFalse();
    expect(JSON.parse(localStorage.getItem(LOOK_ORG_DEFAULT_KEY)!).theme).toBe('pastel-mint');
    http.verify();
  });

  it('an empty domain default clears a stale cached one', async () => {
    localStorage.setItem(LOOK_ORG_DEFAULT_KEY, JSON.stringify({ ...LOOK_BUILTIN_DEFAULT, theme: 'mono' }));
    const svc = create();
    await boot(svc, {}, {});
    expect(root.getAttribute('data-hugm-look-theme')).toBe('hug-neon');
    expect(localStorage.getItem(LOOK_ORG_DEFAULT_KEY)).toBeNull();
  });

  it('resetToDefault drops own choices, falls back to the domain default and syncs the change', async () => {
    const svc = create();
    await boot(svc);
    svc.set('theme', 'mono');
    http.expectOne((r) => r.method === 'PUT').flush({});
    svc.resetToDefault();
    expect(root.getAttribute('data-hugm-look-theme')).toBe('hug-neon');
    expect(localStorage.getItem(LOOK_STORAGE_KEY)).toBeNull();
    const put = http.expectOne((r) => r.method === 'PUT');
    expect(put.request.body).toEqual({ key: 'matrix.appearance.theme', value: 'hug-neon' });
    put.flush({});
  });

  it('setOrgDefault sends only the eight look fields to the admin endpoint', async () => {
    const svc = create();
    await boot(svc);
    svc.setOrgDefault({ ...LOOK_BUILTIN_DEFAULT, accent: 'peach', ...({ layout: 'multi' } as object) } as never);
    const put = http.expectOne((r) => r.method === 'PUT' && r.url === '/bff/admin/matrix/appearance-default');
    expect(Object.keys(put.request.body.prefs).sort()).toEqual([...LOOK_FIELDS].sort());
    expect(put.request.body.prefs.accent).toBe('peach');
    expect(root.getAttribute('data-hugm-look-accent')).withContext('a member with no own choice sees it at once').toBe('peach');
    put.flush({});
  });
});
