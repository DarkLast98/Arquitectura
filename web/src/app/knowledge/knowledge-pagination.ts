import { Component, input, output } from "@angular/core";
import type { Page } from "../domain/catalog-model";

@Component({
  selector: "aip-knowledge-pagination",
  styles: `:host div { display: flex; flex-wrap: wrap; gap: var(--kh-s8); margin-top: var(--kh-s16); }
    :focus-visible { outline: 3px solid var(--kh-focus); outline-offset: 3px; }`,
  template: `
    @let state = page();
    @if (state.offset || state.total > state.limit) {
      <div [attr.aria-label]="copy().pagination" role="group">
        <button type="button" [disabled]="pending() || state.offset === 0" (click)="change.emit(Math.max(0, state.offset - state.limit))">{{ copy().previous }}</button>
        <button type="button" [disabled]="pending() || state.offset + state.limit >= state.total || state.offset + state.limit > 10000"
          (click)="change.emit(state.offset + state.limit)">{{ copy().next }}</button>
      </div>
    }
  `,
})
export class KnowledgePagination {
  readonly page = input.required<Pick<Page<unknown>, "offset" | "total" | "limit">>();
  readonly pending = input(false);
  readonly copy = input.required<{ previous: string; next: string; pagination: string }>();
  readonly change = output<number>();
  protected readonly Math = Math;
}
