import { Component, computed, input } from "@angular/core";
import { markdownBlocks } from "../domain/knowledge-document";

@Component({
  selector: "aip-knowledge-markdown",
  styleUrl: "./knowledge-markdown.css",
  template: `
    @if (sections().length) {
      <nav class="toc" [attr.aria-label]="copy().toc">
        <strong>{{ copy().toc }}</strong>
        <ul>
          @for (item of sections(); track item.index) {
            <li><a [href]="route() + '#knowledge-heading-' + item.index" (click)="jump($event, item.index)">{{ item.title }}</a></li>
          }
        </ul>
      </nav>
    }
    <section class="reader" [attr.aria-label]="copy().content" [attr.lang]="language()">
      @for (block of blocks(); track $index) {
        @switch (block.kind) {
          @case ("heading") { <h3 [id]="'knowledge-heading-' + $index" tabindex="-1">{{ block.text }}</h3> }
          @case ("code") {
            @if (block.diagramFallback) { <p class="diagram-note">{{ copy().diagramFallback }}</p> }
            <pre><code>{{ block.text }}</code></pre>
          }
          @case ("diagram") {
            <figure>
              <figcaption>{{ copy().diagram }}</figcaption>
              <ol>
                @for (edge of block.edges; track $index) {
                  <li><span class="node">{{ edge.from }}</span> <span aria-hidden="true">→</span>
                    <span class="node">{{ edge.to }}</span>
                    @if (edge.label) { <small>{{ edge.label }}</small> }
                  </li>
                }
              </ol>
              <details><summary>{{ copy().diagramText }}</summary><pre><code>{{ block.text }}</code></pre></details>
            </figure>
          }
          @case ("table") {
            <div class="table-scroll" role="region" [attr.aria-label]="copy().documentTable" tabindex="0">
              <table>
                <thead><tr>@for (column of block.columns; track $index) { <th scope="col">{{ column }}</th> }</tr></thead>
                <tbody>@for (row of block.rows; track $index) {
                  <tr>@for (value of row; track $index) { <td>{{ value }}</td> }</tr>
                }</tbody>
              </table>
            </div>
          }
          @case ("paragraph") { <p>{{ block.text }}</p> }
        }
      }
    </section>
  `,
})
export class KnowledgeMarkdown {
  readonly markdown = input.required<string>();
  readonly language = input.required<string>();
  readonly route = input.required<string>();
  readonly copy = input.required<{ toc: string; content: string; diagram: string; diagramText: string;
    diagramFallback: string; documentTable: string }>();
  protected readonly blocks = computed(() => markdownBlocks(this.markdown()));
  protected readonly sections = computed(() => this.blocks().flatMap((block, index) => block.kind === "heading" ?
    [{ index, title: block.text }] : []));

  protected jump(event: Event, index: number) {
    const heading = document.getElementById("knowledge-heading-" + index);
    if (!heading) return;
    event.preventDefault();
    heading.focus();
  }
}
