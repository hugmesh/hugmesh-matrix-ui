import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FitInViewportDirective } from './fit-in-viewport.directive';

@Component({
  standalone: true,
  imports: [FitInViewportDirective],
  template: `
    <div class="anchor" [style.position]="'absolute'" [style.left.px]="left" [style.top.px]="top">
      <button type="button">⋯</button>
      <div class="panel" hugFitInViewport [style.position]="'absolute'" [style.right.px]="0"
           [style.insetBlockStart]="'calc(100% + 0.25rem)'" [style.width.px]="width" [style.height.px]="height">items</div>
    </div>`,
})
class HostComponent {
  left = 200; top = 20; width = 240; height = 180;
}

describe('FitInViewportDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  const panel = () => fixture.nativeElement.querySelector('.panel') as HTMLElement;
  const dir = () => fixture.debugElement.query((d) => d.nativeElement.classList?.contains('panel')).injector.get(FitInViewportDirective);
  const setup = (cfg: Partial<HostComponent>) => {
    fixture = TestBed.createComponent(HostComponent);
    Object.assign(fixture.componentInstance, cfg);
    fixture.detectChanges();
    dir().hugFitReserveBottom = 72;
    dir().fit();
    return panel().getBoundingClientRect();
  };
  beforeEach(() => TestBed.configureTestingModule({ imports: [HostComponent] }));

  it('leaves a panel that already fits where the stylesheet put it', () => {
    const r = setup({ left: 600, top: 20 });
    expect(panel().style.transform).toBe('');
    expect(panel().style.insetBlockEnd).toBe('');
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight - 72);
  });

  it('flips above the trigger when it would run under the footer', () => {
    const r = setup({ left: 600, top: window.innerHeight - 110 });
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight - 72 + 1);
    expect(r.top).toBeGreaterThanOrEqual(0);
  });

  it('caps the height and scrolls inside when neither side has room', () => {
    const r = setup({ left: 600, top: 150, height: window.innerHeight * 2 });
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight - 72 + 1);
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(panel().style.overflowY).toBe('auto');
  });

  it('slides a panel back inside when its anchor is near the left edge', () => {
    const r = setup({ left: 20, top: 20 });
    expect(r.left).toBeGreaterThanOrEqual(8 - 1);
    expect(r.right).toBeLessThanOrEqual(window.innerWidth - 8 + 1);
  });
});
