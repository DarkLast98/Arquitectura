import { KnowledgeError, type KnowledgeGateway } from "../application/knowledge-workspace";
import type { Page } from "../domain/catalog-model";
import type { KnowledgeDetail, KnowledgeDocument } from "../domain/knowledge-document";
import { HttpCatalogGateway } from "./http-catalog-gateway";

type DocumentRow = Omit<KnowledgeDocument, "version"> & { version_label: string };
type DetailRow = DocumentRow & {
  markdown: string;
  revision: number;
  source: { repository: string; path: string; commit_sha: string; sha256: string };
};

export class HttpKnowledgeGateway implements KnowledgeGateway {
  private readonly identity = new HttpCatalogGateway();

  session() {
    return this.identity.session();
  }

  login() {
    window.location.assign("/auth/login?returnUrl=" + encodeURIComponent(window.location.pathname + window.location.search));
  }

  logout() {
    this.identity.logout();
  }

  async documents(org: string, offset: number, search: string): Promise<Page<KnowledgeDocument>> {
    const query = new URLSearchParams({ offset: String(offset) });
    if (search) query.set("q", search);
    const { items, ...page } = await this.get<Page<DocumentRow>>(this.path(org) + "?" + query);
    return { ...page, items: items.map((row) => this.summary(row)) };
  }

  async document(org: string, id: string): Promise<KnowledgeDetail> {
    const row = await this.get<DetailRow>(this.path(org) + "/" + encodeURIComponent(id));
    return {
      ...this.summary(row),
      markdown: row.markdown,
      revision: row.revision,
      repository: row.source.repository,
      path: row.source.path,
      commit: row.source.commit_sha,
      hash: row.source.sha256,
    };
  }

  private summary(row: DocumentRow): KnowledgeDocument {
    return {
      id: row.id, title: row.title, language: row.language, version: row.version_label,
      classification: row.classification, status: row.status,
    };
  }

  private path(org: string) {
    return "/api/v1/organizations/" + encodeURIComponent(org) + "/knowledge/documents";
  }

  private async get<T>(path: string): Promise<T> {
    const response = await fetch(path, { credentials: "same-origin", cache: "no-store", redirect: "error" });
    if (!response.ok) {
      const problem = await response.json().catch(() => null) as { correlation_id?: unknown } | null;
      const correlation = problem?.correlation_id;
      throw new KnowledgeError(response.status, typeof correlation === "string" ? correlation : undefined);
    }
    return await response.json() as T;
  }
}
