import type { Organization, Page, Session } from "../domain/catalog-model";
import type { KnowledgeDetail, KnowledgeDocument } from "../domain/knowledge-document";

export interface KnowledgeGateway {
  session(): Promise<Session>;
  login(): void;
  logout(): void;
  documents(org: string, offset: number, search: string): Promise<Page<KnowledgeDocument>>;
  document(org: string, id: string): Promise<KnowledgeDetail>;
}

export class KnowledgeError extends Error {
  constructor(readonly status: number, readonly correlation?: string) {
    super(String(status));
  }
}

export interface KnowledgeState {
  session: Session | null;
  organization: Organization | null;
  page: Page<KnowledgeDocument> | null;
  document: KnowledgeDetail | null;
  pending: boolean;
  error: KnowledgeError | null;
}

export const initialKnowledgeState: KnowledgeState = {
  session: null,
  organization: null,
  page: null,
  document: null,
  pending: true,
  error: null,
};

export class KnowledgeWorkspace {
  private state = initialKnowledgeState;
  private requestNumber = 0;

  constructor(
    private readonly gateway: KnowledgeGateway,
    private readonly update: (state: KnowledgeState) => void,
  ) {}

  async start(orgId?: string, documentId?: string) {
    await this.request(() => this.gateway.session(), (session) => this.patch({ session }));
    if (!this.state.session?.username) return;
    const org = orgId ?? this.state.session.organizations[0]?.id;
    if (org) await this.selectOrganization(org, documentId);
  }

  async selectOrganization(orgId: string, documentId?: string) {
    this.requestNumber++;
    const organization = this.state.session?.organizations.find((item) => item.id === orgId);
    this.patch({ organization: organization ?? null, page: null, document: null, error: null, pending: false });
    if (!organization) {
      this.patch({ error: new KnowledgeError(403) });
    } else if (documentId) {
      await this.request(() => this.gateway.document(organization.id, documentId), (document) => this.patch({ document }));
    } else {
      await this.list(0, "");
    }
  }

  async list(offset: number, search: string) {
    const organization = this.state.organization;
    if (!organization) return;
    this.patch({ document: null, page: null });
    await this.request(() => this.gateway.documents(organization.id, offset, search), (page) => this.patch({ page }));
  }

  private async request<T>(operation: () => Promise<T>, completed: (value: T) => void) {
    const request = ++this.requestNumber;
    this.patch({ pending: true, error: null });
    try {
      const value = await operation();
      if (request === this.requestNumber) completed(value);
    } catch (cause) {
      if (request !== this.requestNumber) return;
      const error = cause instanceof KnowledgeError ? cause : new KnowledgeError(0);
      this.patch({ page: null, document: null, error });
      if (error.status === 401) this.patch({ session: null, organization: null });
    } finally {
      if (request === this.requestNumber) this.patch({ pending: false });
    }
  }

  private patch(update: Partial<KnowledgeState>) {
    this.state = { ...this.state, ...update };
    this.update(this.state);
  }
}
