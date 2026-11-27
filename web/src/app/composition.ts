import { CATALOG } from "./catalog-token";
import { CatalogWorkspace } from "./application/catalog-workspace";
import { HttpCatalogGateway } from "./adapters/http-catalog-gateway";
import { HttpKnowledgeGateway } from "./adapters/http-knowledge-gateway";
import { KNOWLEDGE } from "./knowledge-token";
export const catalogProvider = {
  provide: CATALOG,
  useFactory: () => new CatalogWorkspace(new HttpCatalogGateway()),
};
export const knowledgeProvider = {
  provide: KNOWLEDGE,
  useFactory: () => new HttpKnowledgeGateway(),
};
