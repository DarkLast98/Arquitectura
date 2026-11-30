import type { Organization, Page, Session } from "../domain/catalog-model";
import type {
  KnowledgeAuditEvent, KnowledgeCapabilities, KnowledgeCategory, KnowledgeCollection, KnowledgeDetail,
  KnowledgeDocument, KnowledgeImportApproval, KnowledgeImportDetails, KnowledgeImportResult,
  KnowledgePreview, KnowledgePreviewRequest, KnowledgeReference, KnowledgeSelection,
} from "../domain/knowledge-document";

export interface KnowledgeDirectory {
  categories: KnowledgeCategory[];
  collections: KnowledgeCollection[];
  capabilities: KnowledgeCapabilities;
}

export interface KnowledgeGateway {
  session(): Promise<Session>;
  login(): void;
  logout(): void;
  cancel(): void;
  directory(selection: KnowledgeSelection): Promise<KnowledgeDirectory>;
  documents(selection: KnowledgeSelection): Promise<Page<KnowledgeDocument>>;
  document(selection: KnowledgeSelection): Promise<KnowledgeDetail>;
  versions(selection: KnowledgeSelection, offset: number): Promise<Page<KnowledgeDocument>>;
  references(selection: KnowledgeSelection, offset: number): Promise<Page<KnowledgeReference>>;
  audit(selection: KnowledgeSelection): Promise<Page<KnowledgeAuditEvent>>;
  preview(org: string, command: KnowledgePreviewRequest): Promise<KnowledgePreview>;
  importApprovals(selection: KnowledgeSelection): Promise<Page<KnowledgeImportApproval>>;
  executeImport(org: string, approval: KnowledgeImportApproval): Promise<KnowledgeImportResult>;
  importStatus(org: string, id: string, byApproval: boolean): Promise<KnowledgeImportDetails>;
}

export class KnowledgeError extends Error {
  constructor(readonly status: number, readonly correlation?: string, readonly code?: string) {
    super(String(status));
  }
}

export interface KnowledgeState {
  session: Session | null;
  organization: Organization | null;
  selection: KnowledgeSelection | null;
  directory: KnowledgeDirectory | null;
  page: Page<KnowledgeDocument> | null;
  document: KnowledgeDetail | null;
  versions: Page<KnowledgeDocument> | null;
  references: Page<KnowledgeReference> | null;
  comparison: KnowledgeDetail | null;
  audit: Page<KnowledgeAuditEvent> | null;
  preview: KnowledgePreview | null;
  importApprovals: Page<KnowledgeImportApproval> | null;
  importAttempt: string | null;
  importRun: KnowledgeImportDetails | null;
  pending: boolean;
  error: KnowledgeError | null;
}

const emptyContent = { page: null, document: null, versions: null, references: null, comparison: null, audit: null, preview: null,
  importApprovals: null, importAttempt: null, importRun: null };
export const initialKnowledgeState: KnowledgeState = {
  session: null, organization: null, selection: null, directory: null, ...emptyContent, pending: true, error: null,
};

export class KnowledgeWorkspace {
  private state = initialKnowledgeState;
  private requestNumber = 0;

  constructor(
    private readonly gateway: KnowledgeGateway,
    private readonly update: (state: KnowledgeState) => void,
  ) {}

  async start(selection: KnowledgeSelection) {
    await this.request(() => this.gateway.session(), (session) => this.patch({ session }));
    if (this.state.session?.username) await this.open(selection);
  }

  async open(selection: KnowledgeSelection) {
    const orgId = selection.organization ?? this.state.session?.organizations[0]?.id;
    const organization = this.state.session?.organizations.find(item => item.id === orgId);
    const previous = this.state.selection;
    const directory = organization?.id === previous?.organization && selection.locale === previous?.locale
        && selection.view === previous?.view ? this.state.directory : null;
    const next = { ...selection, organization: orgId };
    this.patch({ ...emptyContent, organization: organization ?? null, selection: next, directory });
    if (!organization) {
      this.gateway.cancel();
      this.requestNumber++;
      this.patch({ pending: false, error: orgId ? new KnowledgeError(403) : null });
      return;
    }

    await this.request(async () => {
      const available = directory ?? await this.gateway.directory(next);
      if (next.section === "preview") return { directory: available, preview: null };
      if (next.section === "imports") {
        if (!available.capabilities.import) throw new KnowledgeError(403);
        return { directory: available, importApprovals: await this.gateway.importApprovals(next) };
      }
      if (next.section === "audit") {
        if (!available.capabilities.audit) throw new KnowledgeError(403);
        return { directory: available, audit: await this.gateway.audit(next) };
      }
      if (next.document) {
        const [document, versions, references] = await Promise.all([
          this.gateway.document(next), this.gateway.versions(next, 0),
          next.version ? null : this.gateway.references(next, 0),
        ]);
        return { directory: available, document, versions, references };
      }
      return { directory: available, page: await this.gateway.documents(next) };
    }, result => this.patch(result));
  }

  async preview(command: KnowledgePreviewRequest) {
    const org = this.state.organization;
    const authorized = this.state.directory?.capabilities.preview_sources.some(source => source.id === command.source_id);
    if (!org || !authorized || this.state.selection?.section !== "preview") return;
    this.patch({ preview: null });
    await this.request(() => this.gateway.preview(org.id, command), result => this.patch({ preview: result }));
  }

  async executeImport(approvalId: string) {
    const org = this.state.organization;
    const page = this.state.importApprovals;
    const choice = page?.items.find(item => item.id === approvalId);
    if (!org || !page || !choice || this.state.pending || this.state.importAttempt === approvalId
      || this.state.selection?.section !== "imports") return;

    this.patch({ importAttempt: choice.id, importRun: null });
    let runId: string | undefined;
    await this.request(() => this.gateway.executeImport(org.id, choice), result => {
      runId = result.id;
      this.patch({
        importApprovals: { ...page, total: page.total - 1, items: page.items.filter(item => item.id !== choice.id) },
        importRun: { result, preview_sha256: choice.preview_sha256, items: [] },
      });
    });
    if (runId) await this.importStatus(runId, false);
  }

  async importStatus(id: string, byApproval: boolean) {
    const org = this.state.organization;
    if (!org || this.state.pending || this.state.selection?.section !== "imports" || !this.state.directory?.capabilities.import) return;
    const current = this.state.importRun?.result.id;
    if (current && (byApproval || current !== id)) this.patch({ importRun: null });
    await this.request(() => this.gateway.importStatus(org.id, id, byApproval), importRun => this.patch({ importRun }));
  }

  async history(offset: number) {
    const selection = this.state.selection;
    if (!selection?.document) return;
    await this.request(() => this.gateway.versions(selection, offset), versions => this.patch({ versions }));
  }

  async referencePage(offset: number) {
    const selection = this.state.selection;
    if (!selection?.document || selection.version) return;
    await this.request(() => this.gateway.references(selection, offset), references => this.patch({ references }));
  }

  async compare(version: string) {
    const selection = this.state.selection;
    if (!selection?.document) return;
    this.patch({ comparison: null });
    if (version) await this.request(() => this.gateway.document({ ...selection, version }), comparison => this.patch({ comparison }));
  }

  private async request<T>(operation: () => Promise<T>, completed: (value: T) => void) {
    this.gateway.cancel();
    const request = ++this.requestNumber;
    this.patch({ pending: true, error: null });
    try {
      const value = await operation();
      if (request === this.requestNumber) completed(value);
    } catch (cause) {
      if (request !== this.requestNumber) return;
      const error = cause instanceof KnowledgeError ? cause : new KnowledgeError(0);
      this.patch({ error });
      if (error.status === 401) {
        this.patch({ ...emptyContent, session: null, organization: null, directory: null, selection: null });
      }
    } finally {
      if (request === this.requestNumber) this.patch({ pending: false });
    }
  }

  private patch(update: Partial<KnowledgeState>) {
    this.state = { ...this.state, ...update };
    this.update(this.state);
  }
}
