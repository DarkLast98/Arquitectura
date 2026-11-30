import { ChangeDetectorRef, Component, computed, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { initialKnowledgeState, KnowledgeWorkspace } from "./application/knowledge-workspace";
import type {
  KnowledgeCategory, KnowledgeDocument, KnowledgeGovernanceAction, KnowledgeGovernanceControls, KnowledgeLocale, KnowledgeReviewVerdict,
  KnowledgeSection, KnowledgeSelection, KnowledgeView,
} from "./domain/knowledge-document";
import { documentaryFacts } from "./domain/knowledge-document";
import { KnowledgeShell } from "./knowledge/knowledge-shell";
import { KnowledgeMarkdown } from "./knowledge/knowledge-markdown";
import { KnowledgePagination } from "./knowledge/knowledge-pagination";
import { KNOWLEDGE } from "./knowledge-token";

const messages = {
  "es-CO": {
    catalog: "Catálogo arquitectónico", documents: "Documentos", organization: "Organización",
    chooseOrganization: "Selecciona una organización", locale: "Idioma de la interfaz", skip: "Saltar al contenido",
    signin: "Iniciar sesión", signout: "Cerrar sesión", loading: "Cargando", empty: "No hay documentos disponibles",
    search: "Buscar documentos", submit: "Buscar", previous: "Anterior", next: "Siguiente",
    required: "Tu sesión ha caducado. Inicia sesión.", denied: "No tienes permiso para esta acción.",
    missing: "El recurso no está disponible.", failed: "No se pudo completar la solicitud.",
    stale: "La fuente o su estado cambió. Comprueba los datos e inténtalo de nuevo.",
    invalid: "Comprueba los campos de la solicitud.", unavailable: "El servicio no está disponible por el momento.",
    reference: "Referencia", retry: "Volver a cargar", sections: "Navegación de conocimiento",
    content: "Contenido", provenance: "Procedencia", language: "Idioma del documento", source: "Fuente",
    path: "Ruta", commit: "Commit", hash: "Huella de contenido (SHA-256)", classification: "Clasificación",
    version: "Versión", revision: "Revisión", published: "Publicado", draft: "Borrador", in_review: "En revisión",
    approved: "Aprobado", superseded: "Sustituido", unknown: "Desconocido",
    internal: "Interno", confidential: "Confidencial", restricted: "Restringido",
    decisions: "Decisiones (ADR)", agents: "Agentes", audit: "Auditoría", preview: "Previsualizar importación",
    category: "Categoría", collection: "Colección", all: "Todas", view: "Vista", management: "Gestión",
    history: "Historial de versiones", references: "Referencias", compare: "Comparar con otra versión",
    choose: "Selecciona una opción", comparison: "Comparación de contenido", diagram: "Diagrama",
    diagramText: "Fuente del diagrama", actor: "Actor", activity: "Operación", date: "Fecha", resource: "Recurso",
    auditEmpty: "No hay eventos visibles para este filtro", selectSource: "Selecciona una fuente",
    paths: "Rutas Markdown, una por línea", digest: "Huella de la previsualización",
    disposition: "Resultado", ready: "Selección válida para revisar", attention: "La selección requiere revisión",
    new: "Nuevo", duplicate: "Duplicado", conflict: "Conflicto", quarantined: "En cuarentena",
    imports: "Importaciones", importApproval: "Aprobación de importación", approvedOn: "Aprobada el", expiresOn: "Válida hasta",
    noApprovals: "No hay aprobaciones vigentes para este ejecutor.", executeImport: "Ejecutar importación",
    importConfirm: "Confirma el commit, las rutas y la huella de la previsualización aprobada.",
    importDrafts: "Las ediciones incorporadas quedan como borradores.", cancel: "Cancelar", confirm: "Confirmar",
    importRun: "Ejecución", importResult: "Resultado de la importación", lookup: "Consultar estado", lookupBy: "Buscar por",
    lookupId: "Identificador", refreshStatus: "Actualizar estado", checkApprovalRun: "Buscar ejecución por aprobación",
    importedCount: "Borradores incorporados", duplicateCount: "Duplicados", running: "En curso", succeeded: "Completada",
    failed_run: "Fallida", staged: "Borrador incorporado", skipped: "Omitido", pending_item: "Pendiente",
    importDrift: "La previsualización aprobada cambió. Genera una nueva y solicita otra aprobación.",
    importConflict: "La edición entra en conflicto con una versión registrada. Revisa una nueva previsualización.",
    importInvalidApproval: "La aprobación dejó de estar disponible. Actualiza la lista de aprobaciones.",
    importUncertain: "Consulta el estado por aprobación antes de volver a ejecutar.", reloadApprovals: "Actualizar aprobaciones",
    governance: "Gobierno de la versión", review: "Revisar", approve: "Aprobar", publish: "Publicar",
    revokeApproval: "Revocar aprobación", revokePublication: "Revocar publicación", revoked: "Revocada",
    evidenceRef: "Referencia de evidencia verificada", verdict: "Dictamen", accepted: "Aceptar", rejected: "Rechazar",
    reason: "Motivo de revocación", governanceRecorded: "Acción de gobierno registrada", documentList: "Volver a documentos",
    governanceStale: "La revisión documental cambió. Recarga la versión antes de decidir.",
    governanceEvidence: "La referencia de evidencia debe estar verificada para esta acción y versión.",
    governanceSeparation: "La política de segregación impide realizar esta acción con tu perfil.",
    governanceConflict: "El estado de la versión cambió o impide esta acción. Recarga la versión.",
    auditActor: "ID del actor", auditResource: "ID del recurso", auditFrom: "Desde (hora local)", auditTo: "Hasta (hora local)",
    auditDateOrder: "La fecha desde debe ser anterior o igual a la fecha hasta.",
    home: "Inicio", collections: "Colecciones", searchSection: "Búsqueda", access: "Acceso", breadcrumb: "Ruta de navegación",
    openDocuments: "Explorar catálogo", openCollections: "Ver agrupaciones", openDecisions: "Consultar decisiones",
    openAgents: "Abrir fichas", openPreview: "Preparar selección", openImports: "Ver aprobaciones vigentes", openAudit: "Consultar eventos",
    collectionEmpty: "No hay colecciones visibles", collectionContents: "Documentos de la colección", catalogTotal: "Documentos visibles",
    resourceType: "Tipo documental", standardDocument: "Documento", decisionType: "ADR", agentType: "Ficha de agente",
    decisionState: "Estado de la decisión", decisionUnknown: "Sin evidencia de decisión", editorial: "Estado editorial",
    agentTechnical: "Estado técnico", verifiedSkills: "Skills verificadas", unverified: "No verificado", owner: "Propietario declarado",
    purpose: "Propósito declarado", office: "Oficina declarada", documentId: "ID documental", versionId: "ID de versión",
    toc: "Tabla de contenido", documentTable: "Tabla del documento", diagramFallback: "El diagrama se muestra como código de texto.",
    freshnessUnknown: "Vigencia de la fuente sin verificar", hashMissing: "Integridad no verificada", pagination: "Paginación",
    backToList: "Volver al listado", accessRole: "Rol de la sesión", canPreview: "Previsualizar", read: "Consulta documental",
    reader: "Lector", architect: "Arquitecto", organization_admin: "Administración de organización",
    accessGranted: "Habilitado", accessUnavailable: "Sin capacidad efectiva", throttled: "Demasiadas solicitudes. Espera y vuelve a consultar.",
    stageSource: "Fuente y selección", stagePreview: "Resultado de previsualización", stageApproval: "Aprobación y confirmación",
    stageResult: "Estado de ejecución", selectCollection: "Selecciona una colección para consultar sus documentos.",
  },
  "en-US": {
    catalog: "Architecture catalog", documents: "Documents", organization: "Organization",
    chooseOrganization: "Select an organization", locale: "Interface language", skip: "Skip to content",
    signin: "Sign in", signout: "Sign out", loading: "Loading", empty: "No documents available",
    search: "Search documents", submit: "Search", previous: "Previous", next: "Next",
    required: "Your session has expired. Sign in.", denied: "You do not have permission for this action.",
    missing: "The resource is unavailable.", failed: "The request could not be completed.",
    stale: "The source or its state changed. Check your selection and try again.",
    invalid: "Check the request fields.", unavailable: "The service is temporarily unavailable.",
    reference: "Reference", retry: "Reload", sections: "Knowledge navigation",
    content: "Content", provenance: "Provenance", language: "Document language", source: "Source",
    path: "Path", commit: "Commit", hash: "Content hash (SHA-256)", classification: "Classification",
    version: "Version", revision: "Revision", published: "Published", draft: "Draft", in_review: "In review",
    approved: "Approved", superseded: "Superseded", unknown: "Unknown",
    internal: "Internal", confidential: "Confidential", restricted: "Restricted",
    decisions: "Decisions (ADRs)", agents: "Agents", audit: "Audit", preview: "Preview import",
    category: "Category", collection: "Collection", all: "All", view: "View", management: "Management",
    history: "Version history", references: "References", compare: "Compare with another version",
    choose: "Choose an option", comparison: "Content comparison", diagram: "Diagram",
    diagramText: "Diagram source", actor: "Actor", activity: "Operation", date: "Date", resource: "Resource",
    auditEmpty: "No events are visible for this filter", selectSource: "Select a source",
    paths: "Markdown paths, one per line", digest: "Preview digest",
    disposition: "Result", ready: "Selection ready for review", attention: "Selection needs review",
    new: "New", duplicate: "Duplicate", conflict: "Conflict", quarantined: "Quarantined",
    imports: "Imports", importApproval: "Import approval", approvedOn: "Approved on", expiresOn: "Valid until",
    noApprovals: "There are no current approvals for this executor.", executeImport: "Execute import",
    importConfirm: "Confirm the commit, paths and digest of the approved preview.",
    importDrafts: "Imported editions are saved as drafts.", cancel: "Cancel", confirm: "Confirm",
    importRun: "Run", importResult: "Import result", lookup: "Check status", lookupBy: "Look up by",
    lookupId: "Identifier", refreshStatus: "Refresh status", checkApprovalRun: "Find run by approval",
    importedCount: "Drafts imported", duplicateCount: "Duplicates", running: "Running", succeeded: "Completed",
    failed_run: "Failed", staged: "Draft imported", skipped: "Skipped", pending_item: "Pending",
    importDrift: "The approved preview changed. Generate a new preview and request another approval.",
    importConflict: "The edition conflicts with an existing version. Review a new preview.",
    importInvalidApproval: "The approval is no longer available. Refresh the list of approvals.",
    importUncertain: "Check the status by approval before executing again.", reloadApprovals: "Refresh approvals",
    governance: "Version governance", review: "Review", approve: "Approve", publish: "Publish",
    revokeApproval: "Revoke approval", revokePublication: "Revoke publication", revoked: "Revoked",
    evidenceRef: "Verified evidence reference", verdict: "Verdict", accepted: "Accept", rejected: "Reject",
    reason: "Revocation reason", governanceRecorded: "Governance action recorded", documentList: "Back to documents",
    governanceStale: "The document revision changed. Reload the version before deciding.",
    governanceEvidence: "The evidence reference must be verified for this action and version.",
    governanceSeparation: "The separation-of-duties policy prevents this action for your account.",
    governanceConflict: "The version state changed or prevents this action. Reload the version.",
    auditActor: "Actor ID", auditResource: "Resource ID", auditFrom: "From (local time)", auditTo: "To (local time)",
    auditDateOrder: "The start date must be on or before the end date.",
    home: "Home", collections: "Collections", searchSection: "Search", access: "Access", breadcrumb: "Breadcrumb",
    openDocuments: "Explore the catalog", openCollections: "Browse groups", openDecisions: "Review records",
    openAgents: "Open profiles", openPreview: "Prepare selection", openImports: "View current approvals", openAudit: "Review events",
    collectionEmpty: "No visible collections", collectionContents: "Collection documents", catalogTotal: "Visible documents",
    resourceType: "Document type", standardDocument: "Document", decisionType: "ADR", agentType: "Agent profile",
    decisionState: "Decision status", decisionUnknown: "No decision evidence", editorial: "Editorial status",
    agentTechnical: "Technical status", verifiedSkills: "Verified skills", unverified: "Unverified", owner: "Declared owner",
    purpose: "Declared purpose", office: "Declared office", documentId: "Document ID", versionId: "Version ID",
    toc: "Contents", documentTable: "Document table", diagramFallback: "This diagram is shown as text code.",
    freshnessUnknown: "Source freshness unverified", hashMissing: "Integrity unverified", pagination: "Pagination",
    backToList: "Back to listing", accessRole: "Session role", canPreview: "Preview", read: "Document access",
    reader: "Reader", architect: "Architect", organization_admin: "Organization administration",
    accessGranted: "Enabled", accessUnavailable: "No effective capability", throttled: "Too many requests. Wait and reload.",
    stageSource: "Source and selection", stagePreview: "Preview result", stageApproval: "Approval and confirmation",
    stageResult: "Execution status", selectCollection: "Select a collection to browse its documents.",
  },
} as const;

const sectionIcons: Record<KnowledgeSection, string> = {
  home: "⌂", documents: "▤", collections: "▦", decisions: "◇", agents: "✳", search: "⌕",
  preview: "↗", imports: "⇄", audit: "☷", access: "◈",
};
const sections = Object.keys(sectionIcons) as KnowledgeSection[];
const shortcuts = {
  documents: "openDocuments", collections: "openCollections", decisions: "openDecisions", agents: "openAgents",
  preview: "openPreview", imports: "openImports", audit: "openAudit",
} as const;

@Component({
  selector: "aip-root",
  imports: [FormsModule, KnowledgeShell, KnowledgeMarkdown, KnowledgePagination],
  templateUrl: "./knowledge-app.html",
  styleUrl: "./knowledge-app.css",
})
export class KnowledgeApp {
  private readonly gateway = inject(KNOWLEDGE);
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly state = signal(initialKnowledgeState);
  private readonly workspace = new KnowledgeWorkspace(this.gateway, state => this.state.set(state));
  private readonly initial = this.readRoute();
  protected readonly selection = computed(() => this.state().selection ?? this.initial);
  protected readonly locale = computed(() => this.selection().locale);
  protected readonly text = computed(() => messages[this.locale()]);
  protected readonly facts = computed(() => documentaryFacts(this.state().document?.markdown ?? ""));
  protected readonly navigation = computed(() => sections.filter(section => {
    const capabilities = this.state().directory?.capabilities;
    if (section === "audit") return !!capabilities?.audit;
    if (section === "preview") return !!capabilities?.preview_sources.length;
    if (section === "imports") return !!capabilities?.import;
    return true;
  }));
  protected readonly navLinks = computed(() => this.navigation().map(section => ({ label: this.sectionLabel(section),
    href: this.sectionUrl(section), symbol: sectionIcons[section], current: section === this.selection().section })));
  protected readonly homeLinks = computed(() => this.navigation().flatMap(section => {
    const action = shortcuts[section as keyof typeof shortcuts];
    return action ? [{ section, title: this.sectionLabel(section), icon: sectionIcons[section], action: this.text()[action] }] : [];
  }));
  protected readonly selectedCollection = computed(() => this.state().directory?.collections.find(item => item.id === this.selection().collection));
  protected readonly categories = computed(() => {
    const categories = this.state().directory?.categories ?? [];
    const visible = new Set(categories.map(category => category.id));
    const children = new Map<string | null, KnowledgeCategory[]>();
    for (const category of categories) {
      const parent = category.parent_id && visible.has(category.parent_id) ? category.parent_id : null;
      const siblings = children.get(parent) ?? [];
      siblings.push(category);
      children.set(parent, siblings);
    }
    const ordered: KnowledgeCategory[] = [];
    const seen = new Set<string>();
    const append = (roots: KnowledgeCategory[]) => {
      const pending = roots.map(category => ({ category, depth: 0 })).reverse();
      while (pending.length) {
        const { category, depth } = pending.pop()!;
        if (seen.has(category.id)) continue;
        seen.add(category.id);
        ordered.push({ ...category, label: "— ".repeat(Math.min(depth, 8)) + category.label });
        const branch = children.get(category.id) ?? [];
        for (let i = branch.length - 1; i >= 0; i--) pending.push({ category: branch[i], depth: depth + 1 });
      }
    };
    append(children.get(null) ?? []);
    append(categories);
    return ordered;
  });
  protected readonly errorMessage = computed(() => {
    const error = this.state().error;
    switch (error?.code) {
      case "KH_IMPORT_PREVIEW_CHANGED": return this.text().importDrift;
      case "KH_IMPORT_EDITION_CONFLICT": return this.text().importConflict;
      case "KH_IMPORT_APPROVAL_INVALID": return this.text().importInvalidApproval;
      case "KH_GOVERNANCE_STALE": return this.text().governanceStale;
      case "KH_GOVERNANCE_EVIDENCE_REQUIRED": return this.text().governanceEvidence;
      case "KH_GOVERNANCE_SEPARATION": return this.text().governanceSeparation;
      case "KH_GOVERNANCE_CONFLICT": case "KH_GOVERNANCE_REVIEW_REQUIRED": case "KH_GOVERNANCE_APPROVAL_REQUIRED":
        return this.text().governanceConflict;
    }
    switch (error?.status) {
      case 401: return this.text().required;
      case 403: return this.text().denied;
      case 404: return this.text().missing;
      case 409: case 412: return this.text().stale;
      case 400: case 413: case 422: return this.text().invalid;
      case 429: return this.text().throttled;
      case 503: return this.text().unavailable;
      default: return this.text().failed;
    }
  });

  protected search = this.initial.search;
  protected category = this.initial.category;
  protected collection = this.initial.collection;
  protected source = "";
  protected commit = "";
  protected paths = "";
  protected approvalId = "";
  protected lookupKind = "run";
  protected lookupId = "";
  protected governanceAction: KnowledgeGovernanceAction | null = null;
  protected governanceEvidence = "";
  protected governanceVerdict: KnowledgeReviewVerdict = "accepted";
  protected governanceReason = "";
  protected auditActor = this.initial.audit?.actor ?? "";
  protected auditResource = this.initial.audit?.resource ?? "";
  protected auditFrom = this.localDateInput(this.initial.audit?.from);
  protected auditTo = this.localDateInput(this.initial.audit?.to);
  protected readonly uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

  constructor() {
    document.documentElement.lang = this.initial.locale;
    document.title = "Architecture Knowledge Hub · AIP";
    void this.workspace.start(this.initial);
  }

  protected selectOrganization(organization: string) {
    this.search = this.category = this.collection = this.source = this.commit = this.paths = "";
    this.approvalId = this.lookupId = "";
    this.lookupKind = "run";
    this.auditActor = this.auditResource = this.auditFrom = this.auditTo = "";
    this.open({ organization, section: "documents", document: undefined, version: undefined,
      search: "", category: "", collection: "", offset: 0, view: "published", audit: undefined });
  }

  protected changeLocale(locale: KnowledgeLocale) {
    if (locale !== "en-US" && locale !== "es-CO") return;
    document.documentElement.lang = locale;
    this.open({ locale, version: this.state().document?.versionId ?? this.selection().version });
  }

  protected changeView(view: KnowledgeView) {
    if (view !== "management" && view !== "published") return;
    this.open({ view, offset: 0 });
  }

  protected submit() {
    this.open({ search: this.search, category: this.category, collection: this.collection, offset: 0 });
  }

  protected applyAudit() {
    if (this.invalidAuditRange()) return;
    this.open({ search: this.search.trim(), offset: 0, audit: {
      actor: this.auditActor, resource: this.auditResource,
      from: this.auditFrom ? new Date(this.auditFrom).toISOString() : "",
      to: this.auditTo ? new Date(this.auditTo).toISOString() : "",
    } });
  }

  protected invalidAuditRange() {
    return !!this.auditFrom && !!this.auditTo && new Date(this.auditFrom) > new Date(this.auditTo);
  }

  protected page(offset: number) {
    this.open({ offset });
  }

  protected history(offset: number) { void this.workspace.history(offset); }
  protected referencePage(offset: number) { void this.workspace.referencePage(offset); }
  protected compare(version: string) { void this.workspace.compare(version); }
  protected retry() {
    if (this.state().session?.username) this.open({});
    else void this.workspace.start(this.selection());
  }

  protected preview() {
    void this.workspace.preview({ source_id: this.source, commit_sha: this.commit, paths: this.previewPaths() });
  }

  protected previewForForm() {
    const result = this.state().preview;
    if (result?.source_id !== this.source || result.commit_sha !== this.commit) return null;
    const paths = this.previewPaths().sort();
    return paths.length === result.items.length && result.items.every((item, index) => item.path === paths[index]) ? result : null;
  }

  protected selectedApproval() {
    return this.state().importApprovals?.items.find(approval => approval.id === this.approvalId);
  }

  protected confirmCommand(dialog: HTMLDialogElement) {
    dialog.returnValue = "";
    dialog.showModal();
  }

  protected executeImport(dialog: HTMLDialogElement) {
    if (dialog.returnValue === "confirm") void this.workspace.executeImport(this.approvalId);
  }

  protected lookupRun(id = this.lookupId, byApproval = this.lookupKind === "approval") {
    if (new RegExp("^" + this.uuidPattern + "$").test(id)) void this.workspace.importStatus(id, byApproval);
  }

  protected governanceActions(controls: KnowledgeGovernanceControls): KnowledgeGovernanceAction[] {
    const actions: KnowledgeGovernanceAction[] = [];
    if (controls.review) actions.push("review");
    if (controls.approval_review_id) actions.push("approve");
    if (controls.publication_approval_id) actions.push("publish");
    if (controls.revoke_approval_id) actions.push("revokeApproval");
    if (controls.revoke_publication_id) actions.push("revokePublication");
    return actions;
  }

  protected startGovernance(action: KnowledgeGovernanceAction, dialog: HTMLDialogElement) {
    this.governanceAction = action;
    this.governanceEvidence = this.governanceReason = "";
    this.governanceVerdict = "accepted";
    this.changeDetector.detectChanges();
    this.confirmCommand(dialog);
  }

  protected completeGovernance(dialog: HTMLDialogElement) {
    const action = this.governanceAction;
    this.governanceAction = null;
    if (action && dialog.returnValue === "confirm")
      void this.workspace.govern(action, this.governanceVerdict, this.governanceEvidence, this.governanceReason);
  }

  private previewPaths() {
    return this.paths.split(/\r?\n/).map(path => path.trim()).filter(Boolean);
  }

  protected status(value: string): string {
    switch (value) {
      case "draft": case "in_review": case "approved": case "published": case "superseded":
      case "new": case "duplicate": case "conflict": case "quarantined":
      case "running": case "succeeded": case "staged": case "skipped": case "revoked":
        return this.text()[value];
      case "failed": return this.text().failed_run;
      case "pending": return this.text().pending_item;
      default:
        return this.text().unknown;
    }
  }

  protected date(value: string) {
    return new Intl.DateTimeFormat(this.locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  }

  protected sectionLabel(section: KnowledgeSection) {
    return section === "search" ? this.text().searchSection : this.text()[section];
  }

  protected sectionUrl(section: KnowledgeSection) {
    return this.url({ section, document: undefined, version: undefined, search: "", category: "", collection: "",
      offset: 0, view: "published", audit: undefined });
  }

  protected categoryInfo(document: KnowledgeDocument) {
    return this.state().directory?.categories.find(item => item.id === document.categoryId);
  }

  protected typeOf(document: KnowledgeDocument) {
    const slug = this.categoryInfo(document)?.slug;
    if (slug === "adr" || this.selection().section === "decisions") return "decisionType";
    if (slug === "agents" || this.selection().section === "agents") return "agentType";
    return "standardDocument";
  }

  protected hasSnapshotHash(value: string) { return /^[0-9a-f]{64}$/i.test(value); }
  protected readonly hasCollectionFilter = computed(() => ["home", "documents", "search", "collections"].includes(this.selection().section));
  protected readonly canReload = computed(() => {
    const error = this.state().error;
    return !!error && !this.state().importAttempt && (error.status === 0 || error.status === 429 || error.status >= 500 || this.state().governanceAttempt);
  });

  private localDateInput(value?: string) {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }

  protected url(patch: Partial<KnowledgeSelection> = {}) {
    const route = { ...this.selection(), ...patch };
    const base = route.organization ? "/org/" + encodeURIComponent(route.organization) + "/knowledge" : "/knowledge";
    let path = base;
    const query = new URLSearchParams({ lang: route.locale });
    if (route.document) {
      path += "/documents/" + encodeURIComponent(route.document);
      if (route.version) path += "/versions/" + encodeURIComponent(route.version);
      if (route.section !== "documents") query.set("section", route.section);
    } else if (route.section !== "home") {
      path += "/" + route.section;
    }
    if (route.search) query.set("q", route.search);
    if (route.category) query.set("category", route.category);
    if (route.collection) query.set("collection", route.collection);
    if (route.offset) query.set("offset", String(route.offset));
    if (route.view === "management") query.set("view", route.view);
    if (route.section === "audit" && route.audit) {
      const { actor, resource, from, to } = route.audit;
      if (actor) query.set("actor_id", actor);
      if (resource) query.set("resource_id", resource);
      if (from) query.set("from", from);
      if (to) query.set("to", to);
    }
    return path + "?" + query;
  }

  protected signIn() { this.gateway.login(); }
  protected signOut() { this.gateway.logout(); }
  protected skipTarget() { return location.pathname + location.search + "#knowledge-main"; }

  protected skipToContent(event: Event) {
    const main = document.getElementById("knowledge-main");
    if (!main) return;
    event.preventDefault();
    main.focus();
  }

  private open(patch: Partial<KnowledgeSelection>) {
    history.replaceState(null, "", this.url(patch));
    void this.workspace.open({ ...this.selection(), ...patch });
  }

  private readRoute(): KnowledgeSelection {
    const url = new URL(location.href);
    const path = /^(?:\/org\/([^/]+))?\/knowledge(?:\/(home|documents|collections|decisions|agents|search|preview|imports|audit|access))?(?:\/([^/]+))?(?:\/versions\/([^/]+))?\/?$/.exec(url.pathname);
    const query = url.searchParams;
    const section = (query.get("section") ?? path?.[2]) as KnowledgeSection;
    const offset = Number(query.get("offset"));
    return {
      organization: path?.[1], section: sections.includes(section) ? section : path?.[3] ? "documents" : "home",
      document: path?.[3], version: path?.[4], search: query.get("q")?.slice(0, section === "audit" ? 512 : 128) ?? "",
      category: query.get("category") ?? "", collection: query.get("collection") ?? "",
      offset: Number.isInteger(offset) && offset > 0 && offset <= 10000 ? offset : 0,
      locale: query.get("lang") === "en-US" ? "en-US" : "es-CO", view: query.get("view") === "management" ? "management" : "published",
      audit: section === "audit" ? {
        actor: query.get("actor_id")?.slice(0, 36) ?? "", resource: query.get("resource_id")?.slice(0, 36) ?? "",
        from: query.get("from")?.slice(0, 50) ?? "", to: query.get("to")?.slice(0, 50) ?? "",
      } : undefined,
    };
  }
}
