import { bootstrapApplication } from "@angular/platform-browser";
import { catalogProvider, knowledgeProvider } from "./app/composition";
import { App } from "./app/catalog-app";
import { KnowledgeApp } from "./app/knowledge-app";

const path = window.location.pathname;
const isKnowledge = /^\/knowledge\/?$/.test(path) || /^\/org\/[^/]+\/knowledge(?:\/documents\/[^/]+)?\/?$/.test(path);
const boot = isKnowledge
  ? bootstrapApplication(KnowledgeApp, { providers: [knowledgeProvider] })
  : bootstrapApplication(App, { providers: [catalogProvider] });
boot.catch(() =>
  console.error("No se pudo iniciar AIP"),
);
