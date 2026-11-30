import { Component, input, output } from "@angular/core";
import { FormsModule } from "@angular/forms";
import type { Session } from "../domain/catalog-model";
import type { KnowledgeLocale } from "../domain/knowledge-document";

export interface KnowledgeNavLink { label: string; href: string; symbol: string; current: boolean }

@Component({
  selector: "aip-knowledge-shell",
  imports: [FormsModule],
  styleUrl: "./knowledge-shell.css",
  template: `
    <a class="skip" [href]="skipHref()" (click)="skip.emit($event)">{{ copy().skip }}</a>
    <header class="hub-header">
      <a class="hub-brand" href="/" aria-label="AIP · Architecture Intelligence Platform">
        <span class="brand-icon" aria-hidden="true">A</span><span><strong>AIP</strong><small>Architecture Intelligence Platform</small></span>
      </a>
      @if (session()?.username) {
        <label class="org-select">{{ copy().organization }}
          <select [ngModel]="organization()" (ngModelChange)="organizationChange.emit($event)">
            <option value="" disabled>{{ copy().chooseOrganization }}</option>
            @for (value of session()?.organizations ?? []; track value.id) {
              <option [value]="value.id">{{ value.name }}</option>
            }
          </select>
        </label>
      }
      <div class="hub-tools">
        <label>{{ copy().locale }}
          <select [ngModel]="locale()" (ngModelChange)="localeChange.emit($event)">
            <option value="es-CO" lang="es-CO">Español</option>
            <option value="en-US" lang="en-US">English</option>
          </select>
        </label>
        @if (session()?.username) {
          <button type="button" (click)="signOut.emit()">{{ copy().signout }}</button>
        }
      </div>
    </header>
    <div class="hub-layout" [class.single]="!session()?.username">
      @if (session()?.username) {
        <aside class="hub-sidebar">
          <span class="module-name" aria-hidden="true">Knowledge Hub</span>
          <nav [attr.aria-label]="copy().sections">
            @for (item of links(); track item.href) {
              <a [href]="item.href" [attr.aria-current]="item.current ? 'page' : null">
                <span class="nav-icon" aria-hidden="true">{{ item.symbol }}</span>{{ item.label }}
              </a>
            }
          </nav>
          <a class="catalog-return" href="/"><span aria-hidden="true">↗</span>{{ copy().catalog }}</a>
        </aside>
      }
      <ng-content />
    </div>
  `,
})
export class KnowledgeShell {
  readonly copy = input.required<{ skip: string; organization: string; chooseOrganization: string; locale: string;
    signout: string; sections: string; catalog: string }>();
  readonly session = input.required<Session | null>();
  readonly locale = input.required<KnowledgeLocale>();
  readonly organization = input("");
  readonly links = input.required<KnowledgeNavLink[]>();
  readonly skipHref = input.required<string>();
  readonly skip = output<Event>();
  readonly organizationChange = output<string>();
  readonly localeChange = output<KnowledgeLocale>();
  readonly signOut = output<void>();
}
