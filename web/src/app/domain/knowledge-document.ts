export interface KnowledgeDocument {
  id: string;
  categoryId: string;
  versionId: string;
  title: string;
  language: "es-CO" | "en-US";
  version: string;
  classification: "internal" | "confidential" | "restricted";
  status: string;
}

export type KnowledgeListing = "documents" | "decisions" | "agents";
export type KnowledgeSection = KnowledgeListing | "home" | "collections" | "search" | "preview" | "imports" | "audit" | "access";
export type KnowledgeLocale = "es-CO" | "en-US";
export type KnowledgeView = "published" | "management";
export interface KnowledgeSelection {
  organization?: string;
  section: KnowledgeSection;
  document?: string;
  version?: string;
  search: string;
  category: string;
  collection: string;
  offset: number;
  locale: KnowledgeLocale;
  view: KnowledgeView;
  audit?: KnowledgeAuditFilters;
}
export interface KnowledgeCategory { id: string; parent_id: string | null; slug: string; label: string }
export interface KnowledgeCollection { id: string; slug: string; label: string }
export interface KnowledgeReference { relation_type: string; target_kind: "document_version" | "catalog_entity"; target_id: string }
export interface KnowledgeCapabilities {
  audit: boolean;
  import: boolean;
  preview_sources: { id: string; repository: string; authorized_ref: string }[];
}
export interface KnowledgeAuditEvent {
  id: string;
  actor_id: string;
  operation: string;
  resource_kind: string;
  resource_id: string;
  correlation_id: string;
  occurred_at: string;
  changed_fields: string[];
}
export interface KnowledgeAuditFilters {
  actor: string;
  resource: string;
  from: string;
  to: string;
}
export interface KnowledgePreviewRequest { source_id: string; commit_sha: string; paths: string[] }
export interface KnowledgePreview {
  source_id: string;
  commit_sha: string;
  preview_sha256: string;
  can_execute: boolean;
  correlation_id: string;
  items: { path: string; disposition: string; content_sha256: string | null; error_code: string | null }[];
}

export interface KnowledgeImportApproval extends KnowledgePreviewRequest {
  id: string;
  repository: string;
  authorized_ref: string;
  preview_sha256: string;
  approved_at: string;
  expires_at: string;
}

export interface KnowledgeImportResult {
  id: string;
  state: "running" | "succeeded" | "failed";
  commit_sha: string;
  correlation_id: string;
  imported_count: number;
  duplicate_count: number;
  error_code: string | null;
}

export interface KnowledgeImportDetails {
  result: KnowledgeImportResult;
  preview_sha256: string;
  items: { path: string; state: string; content_sha256: string | null; error_code: string | null }[];
}

export interface KnowledgeGovernanceControls {
  version_id: string;
  revision: number;
  review: boolean;
  approval_review_id: string | null;
  publication_approval_id: string | null;
  revoke_approval_id: string | null;
  revoke_publication_id: string | null;
}

export type KnowledgeGovernanceAction = "review" | "approve" | "publish" | "revokeApproval" | "revokePublication";
export type KnowledgeReviewVerdict = "accepted" | "rejected";
export type KnowledgeGovernanceCommand =
  | { action: "review"; verdict: KnowledgeReviewVerdict; evidence_ref: string }
  | { action: "approve"; review_id: string; evidence_ref: string }
  | { action: "publish"; approval_id: string; audience: "internal" }
  | { action: "revokeApproval" | "revokePublication"; record_id: string; reason: string };

export interface KnowledgeGovernanceResult { id: string; version_id: string; revision: number; state: string }

export interface KnowledgeDetail extends KnowledgeDocument {
  markdown: string;
  repository: string;
  path: string;
  commit: string;
  hash: string;
  revision: number;
}

export interface DiagramEdge { from: string; to: string; label: string }
export interface MarkdownBlock {
  kind: "heading" | "paragraph" | "code" | "diagram" | "table";
  text: string;
  edges?: DiagramEdge[];
  columns?: string[];
  rows?: string[][];
  diagramFallback?: boolean;
}

export function documentaryFacts(markdown: string) {
  const frontMatter = /^---\r?\n([\s\S]{0,8192}?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  const body = frontMatter ? markdown.slice(frontMatter[0].length) : markdown;
  const owner = /^owner:\s*([0-9a-f-]{36})\s*$/im.exec(frontMatter?.[1] ?? "")?.[1];
  const section = (labels: string[]) => {
    const heading = new RegExp(`^#{1,6}\\s+(?:${labels.join("|")})\\s*:?\\r?$`, "im").exec(body);
    if (!heading) return undefined;
    const remaining = body.slice(heading.index + heading[0].length).trim();
    const value = remaining.split(/^#{1,6}\s+/m, 1)[0].trim();
    return value.length <= 600 ? value || undefined : undefined;
  };
  return { body, owner, purpose: section(["propósito", "purpose", "misión", "mission"]), office: section(["oficina", "office"]) };
}

// Interpret a small Mermaid subset as text nodes and edges. No renderer executes the source.
export function diagramEdges(source: string): DiagramEdge[] | null {
  if (source.length > 4096 || /[<{}@#&%\\/\u0000-\u0008]/.test(source)) return null;
  const [header, ...lines] = source.split("\n").map(line => line.trim()).filter(Boolean);
  const sequence = header === "sequenceDiagram";
  if ((!sequence && !/^flowchart (TD|TB|LR|RL|BT)$/.test(header ?? "")) || lines.length > 32) return null;
  const nodes = new Map<string, string>();
  const edges: DiagramEdge[] = [];
  const participant = /^participant ([A-Za-z][\w-]{0,31})(?: as ([\p{L}\p{N} .,()_-]{1,60}))?$/u;
  const sequenceLine = /^([A-Za-z][\w-]{0,31})\s*(?:->>|-->>)\s*([A-Za-z][\w-]{0,31})\s*:\s*([\p{L}\p{N} .,()_-]{1,100})$/u;
  const flow = /^([A-Za-z][\w-]{0,31})(?:\[([\p{L}\p{N} .,()_-]{1,60})\])?\s*-->\s*([A-Za-z][\w-]{0,31})(?:\[([\p{L}\p{N} .,()_-]{1,60})\])?$/u;
  for (const line of lines) {
    const declared = sequence ? participant.exec(line) : null;
    if (declared) {
      nodes.set(declared[1], declared[2] ?? declared[1]);
      continue;
    }
    const match = (sequence ? sequenceLine : flow).exec(line);
    if (!match) return null;
    if (sequence) {
      edges.push({ from: match[1], to: match[2], label: match[3] });
    } else {
      if (match[2]) nodes.set(match[1], match[2]);
      if (match[4]) nodes.set(match[3], match[4]);
      edges.push({ from: match[1], to: match[3], label: "" });
    }
  }
  if (!edges.length || new Set(edges.flatMap(edge => [edge.from, edge.to])).size > 24) return null;
  return edges.map(edge => ({ ...edge, from: nodes.get(edge.from) ?? edge.from, to: nodes.get(edge.to) ?? edge.to }));
}

// Only these blocks are rendered. Their contents are always interpolated as text.
export function markdownBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = markdown.split(/\r\n|\n|\r/);
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
  let paragraph: string[] = [];
  let code: string[] | null = null;
  let diagram = false;
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (code !== null) {
      if (/^```\s*$/.test(line)) {
        const text = code.join("\n");
        const edges = diagram ? diagramEdges(text) : null;
        blocks.push(edges ? { kind: "diagram", text, edges } : { kind: "code", text, diagramFallback: diagram });
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (line.includes("|") && lines[index + 1]?.includes("|")) {
      const columns = cells(line);
      const delimiters = cells(lines[index + 1]);
      if (columns.length > 1 && columns.length === delimiters.length && delimiters.every(cell => /^:?-{3,}:?$/.test(cell))) {
        flush();
        const rows: string[][] = [];
        index++;
        while (lines[index + 1]?.includes("|")) {
          const row = cells(lines[index + 1]);
          if (row.length !== columns.length) break;
          rows.push(row);
          index++;
        }
        blocks.push({ kind: "table", text: "", columns, rows });
        continue;
      }
    }
    const heading = /^#{1,6}[ \t]+(.+)$/.exec(line);
    if (line.startsWith("```")) {
      flush();
      code = [];
      diagram = line.trim() === "```mermaid";
    } else if (heading) {
      flush();
      blocks.push({ kind: "heading", text: heading[1] });
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  if (code !== null) blocks.push({ kind: "code", text: code.join("\n"), diagramFallback: diagram });
  flush();
  return blocks;
}
