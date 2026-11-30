import { KnowledgeError, type KnowledgeDirectory, type KnowledgeGateway } from "../application/knowledge-workspace";
import type { Page, Session } from "../domain/catalog-model";
import type {
  KnowledgeAuditEvent, KnowledgeCapabilities, KnowledgeCategory, KnowledgeCollection, KnowledgeDetail, KnowledgeDocument,
  KnowledgeGovernanceCommand, KnowledgeGovernanceControls, KnowledgeGovernanceResult,
  KnowledgeImportApproval, KnowledgeImportDetails, KnowledgeImportResult,
  KnowledgePreview, KnowledgePreviewRequest, KnowledgeReference, KnowledgeSelection,
} from "../domain/knowledge-document";

type DocumentRow = Omit<KnowledgeDocument, "version" | "versionId" | "categoryId"> & {
  version_label: string;
  version_id: string;
  category_id: string;
};
type DetailRow = DocumentRow & {
  markdown: string;
  revision: number;
  source: { repository: string; path: string; commit_sha: string; sha256: string };
};

export class HttpKnowledgeGateway implements KnowledgeGateway {
  private readonly active = new Set<AbortController>();
  private csrf = "";

  async session(): Promise<Session> {
    const { csrf_token, ...session } = await this.request<Session & { csrf_token: string }>("/api/session");
    this.csrf = csrf_token;
    return session;
  }

  login() {
    window.location.assign("/auth/login?returnUrl=" + encodeURIComponent(window.location.pathname + window.location.search));
  }

  logout() {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/auth/logout";
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "__RequestVerificationToken";
    input.value = this.csrf;
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
  }

  cancel() {
    for (const request of this.active) request.abort();
  }

  async directory(selection: KnowledgeSelection): Promise<KnowledgeDirectory> {
    const [categories, collections, capabilities] = await Promise.all([
      this.directoryItems<KnowledgeCategory>(selection, "/categories"),
      this.directoryItems<KnowledgeCollection>(selection, "/collections"),
      this.request<KnowledgeCapabilities>(this.base(selection.organization!) + "/capabilities"),
    ]);
    return { categories, collections, capabilities };
  }

  documents(selection: KnowledgeSelection): Promise<Page<KnowledgeDocument>> {
    const query = this.query(selection, selection.offset);
    if (selection.search) query.set("q", selection.search);
    if (selection.category) query.set("category_id", selection.category);
    const listing = selection.section === "decisions" || selection.section === "agents" ? selection.section : "documents";
    if (selection.collection && listing === "documents") query.set("collection_id", selection.collection);
    return this.summaries(this.base(selection.organization!) + "/" + listing + "?" + query);
  }

  async document(selection: KnowledgeSelection): Promise<KnowledgeDetail> {
    let path = this.documentPath(selection);
    if (selection.version) path += "/versions/" + encodeURIComponent(selection.version);
    const row = await this.request<DetailRow>(path + "?" + this.query(selection, 0, true));
    return {
      ...this.summary(row), markdown: row.markdown, revision: row.revision, repository: row.source.repository,
      path: row.source.path, commit: row.source.commit_sha, hash: row.source.sha256,
    };
  }

  versions(selection: KnowledgeSelection, offset: number) {
    return this.summaries(this.documentPath(selection) + "/versions?" + this.query(selection, offset));
  }

  references(selection: KnowledgeSelection, offset: number) {
    return this.request<Page<KnowledgeReference>>(this.documentPath(selection) + "/references?" + this.query(selection, offset, true));
  }

  audit(selection: KnowledgeSelection) {
    const query = new URLSearchParams({ offset: String(selection.offset) });
    if (selection.search) query.set("operation", selection.search);
    if (selection.audit?.actor) query.set("actor_id", selection.audit.actor);
    if (selection.audit?.resource) query.set("resource_id", selection.audit.resource);
    if (selection.audit?.from) query.set("from", selection.audit.from);
    if (selection.audit?.to) query.set("to", selection.audit.to);
    return this.request<Page<KnowledgeAuditEvent>>(this.base(selection.organization!) + "/audit-events?" + query);
  }

  preview(org: string, command: KnowledgePreviewRequest) {
    return this.request<KnowledgePreview>(this.base(org) + "/synchronizations/preview", command);
  }

  importApprovals(selection: KnowledgeSelection) {
    return this.request<Page<KnowledgeImportApproval>>(this.base(selection.organization!) + "/synchronizations/approvals?"
      + new URLSearchParams({ offset: String(selection.offset) }));
  }

  executeImport(org: string, approval: KnowledgeImportApproval) {
    const { id, source_id, commit_sha, paths, preview_sha256 } = approval;
    // Each approval binds one immutable command. Its UUID also makes retries across tabs deterministic.
    return this.request<KnowledgeImportResult>(this.base(org) + "/synchronizations", {
      approval_id: id, source_id, commit_sha, paths, preview_sha256,
    }, { "Idempotency-Key": id });
  }

  importStatus(org: string, id: string, byApproval: boolean) {
    const resource = (byApproval ? "/approvals/" : "/") + encodeURIComponent(id);
    return this.request<KnowledgeImportDetails>(this.base(org) + "/synchronizations" + resource + "/result");
  }

  governance(selection: KnowledgeSelection, version: string) {
    return this.request<KnowledgeGovernanceControls>(this.versionPath(selection, version) + "/governance");
  }

  govern(selection: KnowledgeSelection, version: KnowledgeDetail, command: KnowledgeGovernanceCommand) {
    const base = this.versionPath(selection, version.versionId);
    const headers = { "If-Match": `"${version.revision}"` };
    switch (command.action) {
      case "review": return this.request<KnowledgeGovernanceResult>(base + "/reviews", {
        verdict: command.verdict, evidence_ref: command.evidence_ref,
      }, headers);
      case "approve": return this.request<KnowledgeGovernanceResult>(base + "/approvals", {
        review_id: command.review_id, evidence_ref: command.evidence_ref,
      }, headers);
      case "publish": return this.request<KnowledgeGovernanceResult>(base + "/publications", {
        approval_id: command.approval_id, audience: command.audience,
      }, headers);
      case "revokeApproval": case "revokePublication": {
        const resource = command.action === "revokeApproval" ? "/approvals/" : "/publications/";
        return this.request<KnowledgeGovernanceResult>(base + resource + encodeURIComponent(command.record_id) + "/revoke",
          { reason: command.reason }, headers);
      }
    }
  }

  private async directoryItems<T>(selection: KnowledgeSelection, route: string) {
    const items: T[] = [];
    for (let offset = 0; offset <= 10000; offset += 100) {
      const query = this.query(selection, offset, true);
      query.set("limit", "100");
      const page = await this.request<Page<T>>(this.base(selection.organization!) + route + "?" + query);
      items.push(...page.items);
      if (offset + page.limit >= page.total || !page.items.length) break;
    }
    return items;
  }

  private async summaries(path: string) {
    const { items, ...page } = await this.request<Page<DocumentRow>>(path);
    return { ...page, items: items.map(row => this.summary(row)) };
  }

  private summary(row: DocumentRow): KnowledgeDocument {
    return {
      id: row.id, categoryId: row.category_id, versionId: row.version_id, title: row.title,
      language: row.language, version: row.version_label, classification: row.classification, status: row.status,
    };
  }

  private base(org: string) {
    return "/api/v1/organizations/" + encodeURIComponent(org) + "/knowledge";
  }

  private documentPath(selection: KnowledgeSelection) {
    return this.base(selection.organization!) + "/documents/" + encodeURIComponent(selection.document!);
  }

  private versionPath(selection: KnowledgeSelection, version: string) {
    return this.documentPath(selection) + "/versions/" + encodeURIComponent(version);
  }

  private query(selection: KnowledgeSelection, offset: number, localized = false) {
    const query = new URLSearchParams({ offset: String(offset) });
    if (selection.view === "management") query.set("view", selection.view);
    if (localized) query.set("language", selection.locale);
    return query;
  }

  private async request<T>(path: string, command?: object, headers: Record<string, string> = {}): Promise<T> {
    const controller = new AbortController();
    this.active.add(controller);
    try {
      const options: RequestInit = { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal };
      if (command) {
        options.method = "POST";
        options.headers = { "Content-Type": "application/json", "X-CSRF-TOKEN": this.csrf, ...headers };
        options.body = JSON.stringify(command);
      }
      const response = await fetch(path, options);
      if (!response.ok) {
        const problem = await response.json().catch(() => null) as { correlation_id?: string; code?: string } | null;
        throw new KnowledgeError(response.status, problem?.correlation_id, problem?.code);
      }
      return await response.json() as T;
    } finally {
      this.active.delete(controller);
    }
  }
}
