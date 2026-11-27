export interface KnowledgeDocument {
  id: string;
  title: string;
  language: "es-CO" | "en-US";
  version: string;
  classification: "internal" | "confidential" | "restricted";
  status: string;
}

export interface KnowledgeDetail extends KnowledgeDocument {
  markdown: string;
  repository: string;
  path: string;
  commit: string;
  hash: string;
  revision: number;
}

export interface MarkdownBlock {
  kind: "heading" | "paragraph" | "code";
  text: string;
}

// Only these blocks are rendered. Their contents are always interpolated as text.
export function markdownBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (const line of markdown.split(/\r\n|\n|\r/)) {
    if (code !== null) {
      if (/^```\s*$/.test(line)) {
        blocks.push({ kind: "code", text: code.join("\n") });
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    const heading = /^#{1,6}[ \t]+(.+)$/.exec(line);
    if (line.startsWith("```")) {
      flush();
      code = [];
    } else if (heading) {
      flush();
      blocks.push({ kind: "heading", text: heading[1] });
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  if (code !== null) blocks.push({ kind: "code", text: code.join("\n") });
  flush();
  return blocks;
}
