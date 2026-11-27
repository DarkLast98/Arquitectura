import { Component, computed, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { initialKnowledgeState, KnowledgeWorkspace } from "./application/knowledge-workspace";
import { markdownBlocks } from "./domain/knowledge-document";
import { KNOWLEDGE } from "./knowledge-token";

const messages = {
  "es-CO": {
    catalog: "Catálogo arquitectónico", documents: "Documentos", organization: "Organización",
    chooseOrganization: "Selecciona una organización", locale: "Idioma de la interfaz", skip: "Saltar al contenido",
    signin: "Iniciar sesión", signout: "Cerrar sesión", loading: "Cargando", empty: "No hay documentos disponibles",
    search: "Buscar documentos", submit: "Buscar", previous: "Anterior", next: "Siguiente",
    required: "Tu sesión ha caducado. Inicia sesión.", denied: "No tienes permiso para esta acción.",
    missing: "El recurso no está disponible.", failed: "No se pudo completar la solicitud.", reference: "Referencia",
    content: "Contenido", provenance: "Procedencia", language: "Idioma del documento", source: "Fuente",
    path: "Ruta", commit: "Commit", hash: "Huella de contenido (SHA-256)", classification: "Clasificación",
    version: "Versión", revision: "Revisión", published: "Publicado",
    internal: "Interno", confidential: "Confidencial", restricted: "Restringido",
  },
  "en-US": {
    catalog: "Architecture catalog", documents: "Documents", organization: "Organization",
    chooseOrganization: "Select an organization", locale: "Interface language", skip: "Skip to content",
    signin: "Sign in", signout: "Sign out", loading: "Loading", empty: "No documents available",
    search: "Search documents", submit: "Search", previous: "Previous", next: "Next",
    required: "Your session has expired. Sign in.", denied: "You do not have permission for this action.",
    missing: "The resource is unavailable.", failed: "The request could not be completed.", reference: "Reference",
    content: "Content", provenance: "Provenance", language: "Document language", source: "Source",
    path: "Path", commit: "Commit", hash: "Content hash (SHA-256)", classification: "Classification",
    version: "Version", revision: "Revision", published: "Published",
    internal: "Internal", confidential: "Confidential", restricted: "Restricted",
  },
} as const;
type Locale = keyof typeof messages;

@Component({
  selector: "aip-root",
  imports: [FormsModule],
  templateUrl: "./knowledge-app.html",
  styleUrl: "./knowledge-app.css",
})
export class KnowledgeApp {
  private readonly gateway = inject(KNOWLEDGE);
  protected readonly state = signal(initialKnowledgeState);
  private readonly workspace = new KnowledgeWorkspace(this.gateway, (state) => this.state.set(state));
  protected readonly locale = signal<Locale>(
    new URL(location.href).searchParams.get("lang") === "en-US" ? "en-US" : "es-CO",
  );
  protected readonly text = computed(() => messages[this.locale()]);
  protected readonly blocks = computed(() => markdownBlocks(this.state().document?.markdown ?? ""));
  protected readonly errorMessage = computed(() => {
    switch (this.state().error?.status) {
      case 401: return this.text().required;
      case 403: return this.text().denied;
      case 404: return this.text().missing;
      default: return this.text().failed;
    }
  });
  protected search = "";
  private appliedSearch = "";

  constructor() {
    document.documentElement.lang = this.locale();
    document.title = "Architecture Knowledge Hub · AIP";
    const match = /^\/org\/([^/]+)\/knowledge(?:\/documents\/([^/]+))?\/?$/.exec(location.pathname);
    void this.workspace.start(match?.[1], match?.[2]);
  }

  protected selectOrganization(id: string) {
    this.search = "";
    this.appliedSearch = "";
    history.replaceState(null, "", this.url(id));
    void this.workspace.selectOrganization(id);
  }

  protected changeLocale(locale: string) {
    if (locale !== "en-US" && locale !== "es-CO") return;
    const url = new URL(location.href);
    url.searchParams.set("lang", locale);
    history.replaceState(null, "", url);
    this.locale.set(locale);
    document.documentElement.lang = locale;
  }

  protected submit() {
    this.appliedSearch = this.search;
    void this.workspace.list(0, this.appliedSearch);
  }

  protected page(offset: number) {
    void this.workspace.list(offset, this.appliedSearch);
  }

  protected url(org: string, id?: string) {
    const base = "/org/" + encodeURIComponent(org) + "/knowledge";
    return base + (id ? "/documents/" + encodeURIComponent(id) : "") + "?lang=" + this.locale();
  }

  protected signIn() {
    this.gateway.login();
  }

  protected signOut() {
    this.gateway.logout();
  }
}
