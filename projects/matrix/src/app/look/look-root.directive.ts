import { Directive, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { LookService } from './look.service';

/**
 * Marks a routed shell component's HOST ELEMENT as a look root: LookService stamps the
 * member's `data-hugm-look-*` attributes on it, and the look rules (LookStylesComponent,
 * which the service puts in the document once) restyle its subtree. Attached through
 * `hostDirectives` on every routed shell, because when federated this remote has no
 * persistent root of its own (the host mounts MATRIX_ROUTES straight into its outlet).
 * Never <body>, so the look cannot leak into the host shell or another remote.
 */
@Directive({
  selector: '[hugLookRoot]',
  standalone: true,
})
export class LookRootDirective implements OnInit, OnDestroy {
  private readonly look = inject(LookService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  ngOnInit(): void {
    this.look.registerRoot(this.el.nativeElement);
  }

  ngOnDestroy(): void {
    this.look.unregisterRoot(this.el.nativeElement);
  }
}
