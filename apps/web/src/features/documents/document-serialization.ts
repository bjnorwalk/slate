import type { JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';

import {
  DEFAULT_DOCUMENT_TITLE,
  EMPTY_DOCUMENT_CONTENT,
  isRecord,
  normalizeDocumentTitle,
  validateDocumentContent,
  type LocalDocument,
} from './local-document';

export type DocumentStats = {
  words: number;
  characters: number;
};

export type ExportedFile = {
  filename: string;
  content: string;
  mimeType: string;
};

export type ImportedDocumentData = {
  title: string;
  content: JSONContent;
};

const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function isSafeLinkHref(href: string): boolean {
  try {
    const parsed = new URL(href.trim());
    return SAFE_LINK_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

export function slugifyFilename(title: string, extension: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  return `${base || 'untitled-document'}${ext}`;
}

export function computeDocumentStats(
  blockSeparatedText: string,
  plainText: string,
): DocumentStats {
  const trimmed = blockSeparatedText.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  return {
    words,
    characters: plainText.length,
  };
}

export function downloadTextFile(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Markdown Serialization (Tiptap JSON -> Markdown)
// ---------------------------------------------------------------------------

function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_~[\]])/g, '\\$1');
}

function serializeInlineCode(text: string): string {
  const matches = text.match(/`+/g);
  const maxRun = matches
    ? Math.max(...matches.map((match) => match.length))
    : 0;
  const fence = '`'.repeat(maxRun + 1);
  const padded =
    text.startsWith('`') || text.endsWith('`') || text.startsWith(' ')
      ? ` ${text} `
      : text;
  return `${fence}${padded}${fence}`;
}

function serializeInlineNode(node: JSONContent): string {
  if (node.type === 'hardBreak') {
    return '  \n';
  }
  if (node.type !== 'text' || typeof node.text !== 'string') {
    return '';
  }

  const marks = Array.isArray(node.marks) ? node.marks : [];
  const hasCode = marks.some((mark) => mark.type === 'code');

  let result = hasCode
    ? serializeInlineCode(node.text)
    : escapeMarkdownText(node.text);

  // Apply non-code, non-link marks inside out, then wrap link on the outside.
  for (const mark of marks) {
    if (mark.type === 'code' || mark.type === 'link') continue;
    if (mark.type === 'bold') {
      result = `**${result}**`;
    } else if (mark.type === 'italic') {
      result = `*${result}*`;
    } else if (mark.type === 'strike') {
      result = `~~${result}~~`;
    }
  }

  const linkMark = marks.find((mark) => mark.type === 'link');
  if (linkMark && isRecord(linkMark.attrs)) {
    const href = linkMark.attrs.href;
    if (typeof href === 'string' && isSafeLinkHref(href)) {
      result = `[${result}](${href})`;
    }
  }

  return result;
}

function serializeInlineContent(nodes?: JSONContent[]): string {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';
  return nodes.map(serializeInlineNode).join('');
}

function serializeListItem(
  item: JSONContent,
  marker: string,
  indent: string,
): string {
  const children = Array.isArray(item.content) ? item.content : [];
  const continuationIndent = `${indent}${' '.repeat(marker.length)}`;
  const lines: string[] = [];

  children.forEach((child, index) => {
    if (child.type === 'paragraph') {
      const text = serializeInlineContent(child.content);
      const paragraphLines = text.split('\n');
      paragraphLines.forEach((line, lineIndex) => {
        if (index === 0 && lineIndex === 0) {
          lines.push(`${indent}${marker}${line}`);
        } else {
          lines.push(`${continuationIndent}${line}`);
        }
      });
    } else if (child.type === 'bulletList' || child.type === 'orderedList') {
      const nested = serializeBlockNode(child, `${indent}  `);
      if (nested) lines.push(nested);
    } else {
      const block = serializeBlockNode(child, continuationIndent);
      if (block) {
        if (index === 0) {
          lines.push(`${indent}${marker}${block.trimStart()}`);
        } else {
          lines.push(block);
        }
      }
    }
  });

  if (lines.length === 0) {
    return `${indent}${marker}`;
  }
  return lines.join('\n');
}

function serializeBlockNode(node: JSONContent, indent = ''): string {
  switch (node.type) {
    case 'heading': {
      const rawLevel = isRecord(node.attrs) ? node.attrs.level : 1;
      const level =
        typeof rawLevel === 'number' && rawLevel >= 1 && rawLevel <= 3
          ? rawLevel
          : 1;
      const text = serializeInlineContent(node.content);
      return `${indent}${'#'.repeat(level)} ${text}`;
    }

    case 'paragraph': {
      const text = serializeInlineContent(node.content);
      return text
        .split('\n')
        .map((line) => `${indent}${line}`)
        .join('\n');
    }

    case 'bulletList': {
      const items = Array.isArray(node.content) ? node.content : [];
      return items
        .map((item) => serializeListItem(item, '- ', indent))
        .join('\n');
    }

    case 'orderedList': {
      const items = Array.isArray(node.content) ? node.content : [];
      const rawStart = isRecord(node.attrs) ? node.attrs.start : 1;
      const start =
        typeof rawStart === 'number' &&
        Number.isInteger(rawStart) &&
        rawStart >= 1
          ? rawStart
          : 1;
      return items
        .map((item, idx) => serializeListItem(item, `${start + idx}. `, indent))
        .join('\n');
    }

    case 'blockquote': {
      const inner = serializeBlocks(node.content ?? []);
      return inner
        .split('\n')
        .map((line) => (line ? `${indent}> ${line}` : `${indent}>`))
        .join('\n');
    }

    case 'codeBlock': {
      const rawLanguage = isRecord(node.attrs) ? node.attrs.language : null;
      const language =
        typeof rawLanguage === 'string' ? rawLanguage.trim() : '';
      const codeText = (node.content ?? [])
        .map((child) => (typeof child.text === 'string' ? child.text : ''))
        .join('');
      const backtickRuns = codeText.match(/`+/g);
      const maxRun = backtickRuns
        ? Math.max(...backtickRuns.map((run) => run.length))
        : 0;
      const fence = '`'.repeat(Math.max(3, maxRun + 1));
      const bodyLines = codeText
        .split('\n')
        .map((line) => `${indent}${line}`)
        .join('\n');
      return `${indent}${fence}${language}\n${bodyLines}\n${indent}${fence}`;
    }

    case 'horizontalRule': {
      return `${indent}---`;
    }

    default:
      return '';
  }
}

function serializeBlocks(blocks: JSONContent[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    parts.push(serializeBlockNode(block));
  }
  return parts.join('\n\n');
}

export function contentToMarkdown(content: JSONContent): string {
  const blocks = Array.isArray(content.content) ? content.content : [];
  if (
    blocks.length === 1 &&
    blocks[0]?.type === 'paragraph' &&
    (!blocks[0].content || blocks[0].content.length === 0)
  ) {
    return '';
  }
  return serializeBlocks(blocks);
}

// ---------------------------------------------------------------------------
// Markdown Parsing (Markdown -> Tiptap JSON)
// ---------------------------------------------------------------------------

type MarkSpec = { type: string; attrs?: Record<string, unknown> };

function mergeTextNodes(nodes: JSONContent[]): JSONContent[] {
  const merged: JSONContent[] = [];
  for (const node of nodes) {
    if (node.type === 'text' && (!node.text || node.text.length === 0)) {
      continue;
    }
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.type === 'text' &&
      node.type === 'text' &&
      JSON.stringify(prev.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      prev.text = `${prev.text ?? ''}${node.text ?? ''}`;
    } else {
      merged.push(node);
    }
  }
  return merged;
}

function withMark(nodes: JSONContent[], mark: MarkSpec): JSONContent[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    const existing = Array.isArray(node.marks) ? node.marks : [];
    const alreadyHas = existing.some((item) => item.type === mark.type);
    if (alreadyHas) return node;
    return {
      ...node,
      marks: [...existing, mark],
    };
  });
}

function parseInlineMarkdown(input: string): JSONContent[] {
  const nodes: JSONContent[] = [];
  let index = 0;

  function pushText(text: string) {
    if (!text) return;
    nodes.push({ type: 'text', text });
  }

  while (index < input.length) {
    const ch = input[index]!;

    // Escaped character
    if (ch === '\\' && index + 1 < input.length) {
      const next = input[index + 1]!;
      if ('\\`*_{}[]()#+-.!~'.includes(next)) {
        pushText(next);
        index += 2;
        continue;
      }
    }

    // Inline code: one or more backticks
    if (ch === '`') {
      let tickCount = 0;
      while (input[index + tickCount] === '`') tickCount += 1;
      const fence = '`'.repeat(tickCount);
      const closeIndex = input.indexOf(fence, index + tickCount);
      if (closeIndex !== -1) {
        let codeText = input.slice(index + tickCount, closeIndex);
        if (
          codeText.length >= 2 &&
          codeText.startsWith(' ') &&
          codeText.endsWith(' ') &&
          codeText.trim().length > 0
        ) {
          codeText = codeText.slice(1, -1);
        }
        if (codeText.length > 0) {
          nodes.push({
            type: 'text',
            text: codeText,
            marks: [{ type: 'code' }],
          });
        }
        index = closeIndex + tickCount;
        continue;
      }
    }

    // Link: [label](href)
    if (ch === '[') {
      const closeBracket = findClosingBracket(input, index);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = input.slice(index + 1, closeBracket);
          const href = input.slice(closeBracket + 2, closeParen).trim();
          const inner = parseInlineMarkdown(label);
          if (isSafeLinkHref(href)) {
            nodes.push(...withMark(inner, { type: 'link', attrs: { href } }));
          } else {
            nodes.push(...inner);
          }
          index = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + italic ***text***
    if (input.startsWith('***', index)) {
      const end = input.indexOf('***', index + 3);
      if (end !== -1 && end > index + 3) {
        const inner = parseInlineMarkdown(input.slice(index + 3, end));
        nodes.push(
          ...withMark(withMark(inner, { type: 'italic' }), { type: 'bold' }),
        );
        index = end + 3;
        continue;
      }
    }

    // Bold **text** or __text__
    if (input.startsWith('**', index) || input.startsWith('__', index)) {
      const delim = input.slice(index, index + 2);
      const end = input.indexOf(delim, index + 2);
      if (end !== -1 && end > index + 2) {
        const inner = parseInlineMarkdown(input.slice(index + 2, end));
        nodes.push(...withMark(inner, { type: 'bold' }));
        index = end + 2;
        continue;
      }
    }

    // Strikethrough ~~text~~
    if (input.startsWith('~~', index)) {
      const end = input.indexOf('~~', index + 2);
      if (end !== -1 && end > index + 2) {
        const inner = parseInlineMarkdown(input.slice(index + 2, end));
        nodes.push(...withMark(inner, { type: 'strike' }));
        index = end + 2;
        continue;
      }
    }

    // Italic *text* or _text_
    if (
      (ch === '*' || ch === '_') &&
      input[index + 1] !== ch &&
      input[index + 1] !== ' '
    ) {
      const end = findClosingSingleDelimiter(input, index + 1, ch);
      if (end !== -1 && end > index + 1) {
        const inner = parseInlineMarkdown(input.slice(index + 1, end));
        nodes.push(...withMark(inner, { type: 'italic' }));
        index = end + 1;
        continue;
      }
    }

    pushText(ch);
    index += 1;
  }

  return mergeTextNodes(nodes);
}

function findClosingBracket(input: string, start: number): number {
  let depth = 0;
  for (let i = start; i < input.length; i += 1) {
    if (input[i] === '\\') {
      i += 1;
      continue;
    }
    if (input[i] === '[') depth += 1;
    else if (input[i] === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingSingleDelimiter(
  input: string,
  from: number,
  delim: string,
): number {
  for (let i = from; i < input.length; i += 1) {
    if (input[i] === '\\') {
      i += 1;
      continue;
    }
    if (
      input[i] === delim &&
      input[i - 1] !== ' ' &&
      input[i + 1] !== delim &&
      input[i - 1] !== delim
    ) {
      return i;
    }
  }
  return -1;
}

function parseParagraphLines(lines: string[]): JSONContent {
  const inlineNodes: JSONContent[] = [];
  lines.forEach((rawLine, idx) => {
    const hasHardBreak = rawLine.endsWith('  ') || rawLine.endsWith('\\');
    const cleanLine = rawLine.endsWith('  ')
      ? rawLine.slice(0, -2)
      : rawLine.endsWith('\\')
        ? rawLine.slice(0, -1)
        : rawLine;
    inlineNodes.push(...parseInlineMarkdown(cleanLine));
    if (idx < lines.length - 1) {
      if (hasHardBreak) {
        inlineNodes.push({ type: 'hardBreak' });
      } else {
        inlineNodes.push({ type: 'text', text: ' ' });
      }
    }
  });
  const merged = mergeTextNodes(inlineNodes);
  return merged.length > 0
    ? { type: 'paragraph', content: merged }
    : { type: 'paragraph' };
}

function isHorizontalRule(line: string): boolean {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function matchListLine(line: string): {
  indent: number;
  kind: 'bullet' | 'ordered';
  start: number;
  text: string;
} | null {
  const bullet = /^(\s*)([-*+])\s+(.*)$/.exec(line);
  if (bullet) {
    return {
      indent: bullet[1]?.length ?? 0,
      kind: 'bullet',
      start: 1,
      text: bullet[3] ?? '',
    };
  }
  const ordered = /^(\s*)(\d+)\.\s+(.*)$/.exec(line);
  if (ordered) {
    const parsedStart = Number.parseInt(ordered[2] ?? '1', 10);
    return {
      indent: ordered[1]?.length ?? 0,
      kind: 'ordered',
      start: Number.isFinite(parsedStart) && parsedStart >= 1 ? parsedStart : 1,
      text: ordered[3] ?? '',
    };
  }
  return null;
}

function isBlockStart(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^(`{3,}|~{3,})/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (isHorizontalRule(line)) return true;
  if (matchListLine(line)) return true;
  return false;
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
  kind: 'bullet' | 'ordered',
  firstStart: number,
): { node: JSONContent; nextIndex: number } {
  const items: JSONContent[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) {
      index += 1;
      break;
    }
    const match = matchListLine(line);
    if (!match || match.indent < baseIndent) break;
    if (match.indent === baseIndent && match.kind !== kind) break;

    if (match.indent === baseIndent) {
      const itemContent: JSONContent[] = [parseParagraphLines([match.text])];
      index += 1;

      // Consume nested lists indented deeper than baseIndent
      while (index < lines.length) {
        const nextLine = lines[index]!;
        if (!nextLine.trim()) break;
        const nested = matchListLine(nextLine);
        if (nested && nested.indent > baseIndent) {
          const parsedNested = parseListBlock(
            lines,
            index,
            nested.indent,
            nested.kind,
            nested.start,
          );
          itemContent.push(parsedNested.node);
          index = parsedNested.nextIndex;
          continue;
        }
        break;
      }

      items.push({ type: 'listItem', content: itemContent });
    } else {
      break;
    }
  }

  const listNode: JSONContent =
    kind === 'bullet'
      ? { type: 'bulletList', content: items }
      : {
          type: 'orderedList',
          ...(firstStart !== 1 ? { attrs: { start: firstStart } } : {}),
          content: items,
        };

  return { node: listNode, nextIndex: index };
}

function parseMarkdownBlocks(lines: string[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index]!;
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = /^\s*(`{3,}|~{3,})([^\s`~]*)\s*$/.exec(line);
    if (fenceMatch) {
      const fenceToken = fenceMatch[1]!;
      const fenceChar = fenceToken[0]!;
      const fenceLen = fenceToken.length;
      const language = (fenceMatch[2] ?? '').trim();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index]!;
        const closeMatch = new RegExp(
          `^\\s*${fenceChar}{${fenceLen},}\\s*$`,
        ).exec(candidate);
        if (closeMatch) {
          index += 1;
          break;
        }
        codeLines.push(candidate);
        index += 1;
      }
      const codeText = codeLines.join('\n');
      blocks.push({
        type: 'codeBlock',
        ...(language ? { attrs: { language } } : {}),
        ...(codeText ? { content: [{ type: 'text', text: codeText }] } : {}),
      });
      continue;
    }

    // Heading (#, ##, ### — deeper headings clamp to level 3 per Slate schema)
    const headingMatch = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1]!.length) as 1 | 2 | 3;
      const headingText = (headingMatch[2] ?? '').replace(/\s+#+\s*$/, '');
      const inline = parseInlineMarkdown(headingText);
      blocks.push({
        type: 'heading',
        attrs: { level },
        ...(inline.length > 0 ? { content: inline } : {}),
      });
      index += 1;
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(line)) {
      blocks.push({ type: 'horizontalRule' });
      index += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index]!)) {
        quoteLines.push(lines[index]!.replace(/^\s*>\s?/, ''));
        index += 1;
      }
      const innerBlocks = parseMarkdownBlocks(quoteLines);
      blocks.push({
        type: 'blockquote',
        content: innerBlocks.length > 0 ? innerBlocks : [{ type: 'paragraph' }],
      });
      continue;
    }

    // Lists
    const listMatch = matchListLine(line);
    if (listMatch) {
      const parsed = parseListBlock(
        lines,
        index,
        listMatch.indent,
        listMatch.kind,
        listMatch.start,
      );
      blocks.push(parsed.node);
      index = parsed.nextIndex;
      continue;
    }

    // Paragraph
    const paragraphLines: string[] = [line];
    index += 1;
    while (index < lines.length && !isBlockStart(lines[index]!)) {
      paragraphLines.push(lines[index]!);
      index += 1;
    }
    blocks.push(parseParagraphLines(paragraphLines));
  }

  return blocks;
}

export function markdownToContent(markdown: string): JSONContent {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const blocks = parseMarkdownBlocks(normalized.split('\n'));
  if (blocks.length === 0) {
    return {
      type: 'doc',
      content: [{ type: 'paragraph' }],
    };
  }
  return {
    type: 'doc',
    content: blocks,
  };
}

// ---------------------------------------------------------------------------
// High-Level Export & Import Helpers
// ---------------------------------------------------------------------------

export function exportDocumentAsMarkdown(doc: {
  title: string;
  content: JSONContent;
}): ExportedFile {
  return {
    filename: slugifyFilename(doc.title, '.md'),
    content: contentToMarkdown(doc.content),
    mimeType: 'text/markdown;charset=utf-8',
  };
}

export function exportDocumentAsJson(doc: {
  title: string;
  updatedAt: string;
  content: JSONContent;
}): ExportedFile {
  const payload: LocalDocument = {
    version: 1,
    title: normalizeDocumentTitle(doc.title),
    updatedAt: doc.updatedAt,
    content: doc.content,
  };
  return {
    filename: slugifyFilename(doc.title, '.json'),
    content: JSON.stringify(payload, null, 2),
    mimeType: 'application/json;charset=utf-8',
  };
}

function titleFromFilename(filename: string): string {
  const base = filename
    .replace(/^.*[\\/]/, '')
    .replace(/\.(md|markdown|json|txt)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return base || DEFAULT_DOCUMENT_TITLE;
}

export function parseImportedFile(
  filename: string,
  raw: string,
  schema: Schema,
): ImportedDocumentData {
  const lower = filename.toLowerCase();
  const isJson = lower.endsWith('.json');

  if (isJson) {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      throw new Error('Imported JSON must be a document object');
    }

    // Format 1: v2 workspace export -> import its active document
    if (
      parsed.version === 2 &&
      Array.isArray(parsed.documents) &&
      typeof parsed.activeDocumentId === 'string'
    ) {
      const target = parsed.documents.find(
        (entry): entry is Record<string, unknown> =>
          isRecord(entry) && entry.id === parsed.activeDocumentId,
      );
      const fallback = isRecord(parsed.documents[0])
        ? parsed.documents[0]
        : null;
      const chosen = target ?? fallback;
      if (!chosen) {
        throw new Error('Imported workspace contains no documents');
      }
      const title =
        typeof chosen.title === 'string'
          ? normalizeDocumentTitle(chosen.title)
          : titleFromFilename(filename);
      const content = validateDocumentContent(chosen.content, schema);
      return { title, content };
    }

    // Format 2: v1 LocalDocument or WorkspaceDocument ({ title, content })
    if ('content' in parsed && isRecord(parsed.content)) {
      const title =
        typeof parsed.title === 'string'
          ? normalizeDocumentTitle(parsed.title)
          : titleFromFilename(filename);
      const content = validateDocumentContent(parsed.content, schema);
      return { title, content };
    }

    // Format 3: Raw Tiptap JSONContent ({ type: 'doc', content: [...] })
    if (parsed.type === 'doc') {
      const content = validateDocumentContent(parsed, schema);
      return {
        title: normalizeDocumentTitle(titleFromFilename(filename)),
        content,
      };
    }

    throw new Error('Unsupported JSON document format');
  }

  // Markdown / plain text import
  const content = validateDocumentContent(markdownToContent(raw), schema);
  return {
    title: normalizeDocumentTitle(titleFromFilename(filename)),
    content: content ?? EMPTY_DOCUMENT_CONTENT,
  };
}
