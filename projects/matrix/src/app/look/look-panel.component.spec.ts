import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LookPanelComponent } from './look-panel.component';
import { LOOK_BUILTIN_DEFAULT, LookPreferences, LookService } from './look.service';
import { SessionService } from '../session.service';

class LookStub {
  prefs = signal<LookPreferences>({ ...LOOK_BUILTIN_DEFAULT });
  syncError = signal<string | null>(null);
  set = jasmine.createSpy('set').and.callFake((k: keyof LookPreferences, v: never) =>
    this.prefs.set({ ...this.prefs(), [k]: v }));
  resetToDefault = jasmine.createSpy('resetToDefault');
  setOrgDefault = jasmine.createSpy('setOrgDefault');
  snapshot = () => ({ ...this.prefs() });
  isCustomised = () => false;
}

describe('LookPanelComponent (hugmesh-generator#1582)', () => {
  let look: LookStub;
  const admin = signal(false);

  function render() {
    TestBed.configureTestingModule({
      imports: [LookPanelComponent],
      providers: [
        { provide: LookService, useFactory: () => (look = new LookStub()) },
        { provide: SessionService, useValue: { isAdmin: admin } },
      ],
    });
    const f = TestBed.createComponent(LookPanelComponent);
    f.detectChanges();
    return f;
  }

  it('offers every option as a real radio in a labelled group, the current one checked', () => {
    const el: HTMLElement = render().nativeElement;
    for (const field of ['theme', 'accent', 'appearance', 'density', 'font', 'textSize']) {
      const group = el.querySelector(`[data-testid="look-group-${field}"]`) as HTMLFieldSetElement;
      expect(group?.tagName).withContext(field).toBe('FIELDSET');
      expect(group.querySelector('legend')?.textContent?.trim()).toBeTruthy();
      expect(group.getAttribute('aria-describedby')).toBe(`look-help-${field}`);
    }
    const dark = el.querySelector('[data-testid="look-appearance-dark"]') as HTMLInputElement;
    expect(dark.type).toBe('radio');
    expect(dark.checked).toBeTrue();
    expect(el.querySelectorAll('[data-testid^="look-font-"]').length).toBe(4);
  });

  it('choosing an option sets it and announces it politely', async () => {
    const f = render();
    const el: HTMLElement = f.nativeElement;
    (el.querySelector('[data-testid="look-font-dyslexic"]') as HTMLInputElement).click();
    expect(look.set).toHaveBeenCalledWith('font', 'dyslexic');
    await new Promise((r) => setTimeout(r));
    f.detectChanges();
    const live = el.querySelector('[data-testid="look-announcement"]')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toContain('Font: Dyslexia-friendly');
  });

  it('the two switches set high contrast and reduced motion', () => {
    const el: HTMLElement = render().nativeElement;
    (el.querySelector('[data-testid="look-highContrast"]') as HTMLInputElement).click();
    (el.querySelector('[data-testid="look-reducedMotion"]') as HTMLInputElement).click();
    expect(look.set).toHaveBeenCalledWith('highContrast', true);
    expect(look.set).toHaveBeenCalledWith('reducedMotion', true);
  });

  it('only an admin sees "Save as the default for everyone"', () => {
    admin.set(false);
    expect(render().nativeElement.querySelector('[data-testid="look-save-default"]')).toBeNull();
  });

  it('an admin can save the current look for everyone', () => {
    admin.set(true);
    const el: HTMLElement = render().nativeElement;
    (el.querySelector('[data-testid="look-save-default"]') as HTMLButtonElement).click();
    expect(look.setOrgDefault).toHaveBeenCalledWith(jasmine.objectContaining({ theme: 'hug-neon' }));
    admin.set(false);
  });

  it('a save that did not reach the server is announced', async () => {
    const f = render();
    look.syncError.set('Could not save that to your account.');
    f.detectChanges();
    await new Promise((r) => setTimeout(r));
    f.detectChanges();
    expect(f.nativeElement.querySelector('[data-testid="look-announcement"]').textContent).toContain('Could not save');
  });
});
