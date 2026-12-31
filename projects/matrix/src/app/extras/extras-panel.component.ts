import { Component, OnInit, inject } from '@angular/core';
import { EXTRAS, ExtrasService } from './extras.service';

/** Settings: the chat's optional extras, and whether others may see which Discord account is mine. */
@Component({
  selector: 'hug-extras-panel',
  standalone: true,
  templateUrl: './extras-panel.component.html',
  styleUrl: './extras-panel.component.scss',
})
export class ExtrasPanelComponent implements OnInit {
  readonly extras = inject(ExtrasService);
  readonly groups = [...new Set(EXTRAS.map((e) => e.group))].map((name) => ({ name, items: EXTRAS.filter((e) => e.group === name) }));

  ngOnInit(): void {
    void this.extras.load();
  }
}
