import { AfterViewInit, Directive, ElementRef, Input, NgZone, OnDestroy, inject } from '@angular/core';

/**
 * Keeps an absolutely positioned popover (the post "…" menu, the author Actions panel, the
 * Appearance panel) on screen. The panels are anchored under their trigger with plain CSS, which
 * knows nothing about the viewport: near the bottom of the window they ran under the page footer
 * or off the bottom (the lower items were unreachable), and on a phone a panel anchored to a
 * trigger near the left edge ran off the left side.
 *
 * On creation (the panel is rendered when it opens) and whenever the window or the panel's own
 * size changes it:
 *  - flips the panel above its trigger when there is more room there than below;
 *  - caps its height to the room it has and lets it scroll inside, so nothing is cut off;
 *  - slides it sideways until it sits inside the viewport (8px margin).
 * `hugFitReserveBottom` is the height of the fixed footer bar the panel must not run under.
 */
@Directive({ selector: '[hugFitInViewport]', standalone: true })
export class FitInViewportDirective implements AfterViewInit, OnDestroy {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);

  @Input() hugFitReserveBottom = 72;

  private ro?: ResizeObserver;
  private frame = 0;
  private readonly onWin = (): void => this.schedule();

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      window.addEventListener('resize', this.onWin, { passive: true });
      window.addEventListener('scroll', this.onWin, { passive: true, capture: true });
      if (typeof ResizeObserver !== 'undefined') {
        this.ro = new ResizeObserver(() => this.schedule());
        this.ro.observe(this.el.nativeElement);
      }
    });
    this.schedule();
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onWin);
    window.removeEventListener('scroll', this.onWin, { capture: true } as EventListenerOptions);
    this.ro?.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.fit();
    });
  }

  /** Public so a test can run it synchronously. */
  fit(): void {
    const panel = this.el.nativeElement;
    if (getComputedStyle(panel).position === 'static') return;   // an inline (in-flow) variant: nothing to place
    const anchor = (panel.offsetParent as HTMLElement | null) ?? panel.parentElement;
    if (!anchor) return;
    const m = 8;
    const vh = window.innerHeight - this.hugFitReserveBottom;
    const vw = window.innerWidth;
    // Undo our own previous placement so we measure the panel as the stylesheet draws it.
    for (const p of ['insetBlockStart', 'insetBlockEnd', 'maxHeight', 'overflowY', 'transform', 'maxWidth']) {
      (panel.style as unknown as Record<string, string>)[p] = '';
    }
    panel.style.maxWidth = `calc(100vw - ${2 * m}px)`;
    const a = anchor.getBoundingClientRect();
    const r = panel.getBoundingClientRect();
    if (r.bottom > vh) {
      const below = Math.max(0, vh - a.bottom - m);
      const above = Math.max(0, a.top - m);
      if (above > below && above >= Math.min(r.height, 160)) {
        panel.style.insetBlockStart = 'auto';
        panel.style.insetBlockEnd = 'calc(100% + 0.25rem)';
        if (r.height > above) {
          panel.style.maxHeight = `${Math.floor(above)}px`;
          panel.style.overflowY = 'auto';
        }
      } else if (r.height > below) {
        panel.style.maxHeight = `${Math.max(120, Math.floor(below))}px`;
        panel.style.overflowY = 'auto';
      }
    }
    const f = panel.getBoundingClientRect();
    let dx = 0;
    if (f.left < m) dx = m - f.left;
    else if (f.right > vw - m) dx = vw - m - f.right;
    if (dx) panel.style.transform = `translateX(${Math.round(dx)}px)`;
  }
}
