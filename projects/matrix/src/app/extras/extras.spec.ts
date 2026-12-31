import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { cleanLinks, hueOf, randomlyNamed } from './extras';
import { ExtrasPanelComponent } from './extras-panel.component';
import { ExtrasService } from './extras.service';

describe('extras', () => {
  it('takes tracking out of links and leaves everything else alone', () => {
    const cases: [string, string][] = [
      ['see https://a.example/x?utm_source=b&id=5#top ok', 'see https://a.example/x?id=5#top ok'],
      ['https://a.example/?fbclid=1', 'https://a.example/'],
      ['https://youtu.be/abc?si=xyz&t=30', 'https://youtu.be/abc?t=30'],
      ['https://a.example/?si=1&s=2&ref=3', 'https://a.example/?si=1&s=2&ref=3'],
      ['https://x.com/a/status/1?s=20&t=q', 'https://x.com/a/status/1'],
      ['utm_source=b is a word, https://a.example/a%20b?q=%2B+c', 'utm_source=b is a word, https://a.example/a%20b?q=%2B+c'],
    ];
    for (const [before, after] of cases) expect(cleanLinks(before)).toBe(after);
  });

  it('renames a file but keeps its ending, type and content', async () => {
    const f = randomlyNamed(new File(['hey'], 'Me at home.PNG', { type: 'image/png' }));
    expect(f.name).toMatch(/^[0-9a-f]{12}\.png$/);
    expect(f.type).toBe('image/png');
    expect(await f.text()).toBe('hey');
    expect(randomlyNamed(new File([], 'notes')).name).toMatch(/^[0-9a-f]{12}$/);
  });

  it('gives one person one colour', () => {
    expect(hueOf('@a:x')).toBe(hueOf('@a:x'));
    expect(hueOf('@a:x')).not.toBe(hueOf('@b:x'));
  });

  describe('the switches', () => {
    let http: HttpTestingController;
    beforeEach(() => {
      localStorage.removeItem('hug.matrix.extras.v1');
      TestBed.configureTestingModule({ imports: [ExtrasPanelComponent], providers: [provideHttpClient(), provideHttpClientTesting()] });
      http = TestBed.inject(HttpTestingController);
    });
    afterEach(() => { http.verify(); localStorage.removeItem('hug.matrix.extras.v1'); });

    it('follow the account, and save one change at a time', async () => {
      const f = TestBed.createComponent(ExtrasPanelComponent);
      f.detectChanges();
      http.expectOne('/bff/user/preferences').flush({ 'matrix.extra.cleanLinks': 'true', 'matrix.extra.deviceIcons': 'false', 'matrix.extra.unknown': 'true' });
      await f.whenStable();
      f.detectChanges();
      const box = (id: string): HTMLInputElement => f.nativeElement.querySelector(`[data-testid="extra-${id}"]`);
      expect([box('cleanLinks').checked, box('deviceIcons').checked, box('hideTyping').checked, box('show-link').checked]).toEqual([true, false, false, false]);
      box('hideTyping').click();
      const put = http.expectOne('/bff/user/preferences');
      expect(put.request.body).toEqual({ key: 'matrix.extra.hideTyping', value: 'true' });
      put.flush({});
      expect(TestBed.inject(ExtrasService).on('hideTyping')).toBeTrue();
    });

    it('never claim that others can or cannot see my Discord account when that was not saved', async () => {
      const s = TestBed.inject(ExtrasService);
      s.showLink.set(true);
      const done = s.setShowLink(false);
      http.expectOne('/bff/user/preferences').flush('', { status: 500, statusText: 'no' });
      await done;
      expect(s.showLink()).toBeTrue();
      expect(s.error()).toContain('nothing changed');
    });
  });
});
