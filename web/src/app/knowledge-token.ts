import { InjectionToken } from "@angular/core";
import type { KnowledgeGateway } from "./application/knowledge-workspace";

export const KNOWLEDGE = new InjectionToken<KnowledgeGateway>("KnowledgeGateway");
