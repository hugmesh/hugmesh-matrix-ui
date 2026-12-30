import { Component, ViewEncapsulation } from '@angular/core';

/**
 * Carries the member's look rules (look-rules.scss) with the remote, wherever it runs.
 *
 * The host shell loads this remote's remoteEntry.json and exposed routes, never its global
 * styles.css, so rules that live there never reach an embedded member (the bug that
 * hugmesh-mastodon-ui#47 fixed for Mastodon). LookRootDirective renders one of these beside
 * each routed shell host, which puts the rules in the document. ViewEncapsulation.None is
 * deliberate: the rules are scoped by their own `[data-hugm-look]` selector and must reach
 * every child component. The host takes no part in layout.
 */
@Component({
  selector: 'hug-matrix-look-styles',
  standalone: true,
  host: { style: 'display: none' },
  template: '',
  styleUrl: './look-rules.scss',
  encapsulation: ViewEncapsulation.None,
})
export class LookStylesComponent {}
