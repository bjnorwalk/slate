import type { Editor } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';

export type SlashCommandId =
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'paragraph'
  | 'bulletList'
  | 'orderedList'
  | 'blockquote'
  | 'codeBlock'
  | 'horizontalRule';

export type SlashCommandItem = {
  id: SlashCommandId;
  label: string;
  description: string;
  keywords: readonly string[];
  badge: string;
};

export type SlashCommandRange = {
  from: number;
  to: number;
};

export type SlashCommandMatch = {
  query: string;
  range: SlashCommandRange;
};

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: 'heading1',
    label: 'Heading 1',
    description: 'Large section heading',
    keywords: ['h1', 'heading', 'heading 1', 'title', 'large'],
    badge: 'H1',
  },
  {
    id: 'heading2',
    label: 'Heading 2',
    description: 'Medium section heading',
    keywords: ['h2', 'heading', 'heading 2', 'subtitle', 'section'],
    badge: 'H2',
  },
  {
    id: 'heading3',
    label: 'Heading 3',
    description: 'Small section heading',
    keywords: ['h3', 'heading', 'heading 3', 'subheading', 'small'],
    badge: 'H3',
  },
  {
    id: 'paragraph',
    label: 'Paragraph',
    description: 'Plain body text',
    keywords: ['p', 'paragraph', 'text', 'body', 'plain'],
    badge: 'P',
  },
  {
    id: 'bulletList',
    label: 'Bullet List',
    description: 'Unordered list of items',
    keywords: ['ul', 'bullet', 'list', 'unordered', 'dots'],
    badge: '•',
  },
  {
    id: 'orderedList',
    label: 'Ordered List',
    description: 'Numbered list of items',
    keywords: ['ol', 'ordered', 'numbered', 'list', '1'],
    badge: '1.',
  },
  {
    id: 'blockquote',
    label: 'Blockquote',
    description: 'Highlighted quotation',
    keywords: ['quote', 'blockquote', 'callout', 'cite'],
    badge: '“',
  },
  {
    id: 'codeBlock',
    label: 'Code Block',
    description: 'Formatted code snippet',
    keywords: ['code', 'codeblock', 'pre', 'snippet', 'fence'],
    badge: '</>',
  },
  {
    id: 'horizontalRule',
    label: 'Horizontal Rule',
    description: 'Visual section divider',
    keywords: ['hr', 'divider', 'rule', 'line', 'horizontal', 'separator'],
    badge: '—',
  },
] as const;

const MAX_SLASH_QUERY_LENGTH = 32;

export function detectSlashCommand(
  state: EditorState,
  isEditable = true,
): SlashCommandMatch | null {
  if (!isEditable) return null;

  const { selection } = state;
  if (!selection.empty) return null;

  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;
  if ($from.parent.type.name === 'codeBlock') return null;

  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    '\n',
    '\0',
  );
  const match = /(?:^|\s)(\/([^\n/\0]*))$/.exec(textBefore);
  if (!match) return null;

  const token = match[1];
  const query = match[2];
  if (token === undefined || query === undefined) return null;
  if (query.length > MAX_SLASH_QUERY_LENGTH) return null;
  if (/^\s/.test(query)) return null;

  const from = selection.from - token.length;
  const to = selection.from;
  if (from < 1 || to < from) return null;

  return {
    query,
    range: { from, to },
  };
}

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...SLASH_COMMANDS];

  const terms = normalized.split(/\s+/).filter(Boolean);

  const scored: { item: SlashCommandItem; score: number }[] = [];

  for (const item of SLASH_COMMANDS) {
    const label = item.label.toLowerCase();
    const desc = item.description.toLowerCase();
    const keywords = item.keywords;

    const allMatch = terms.every(
      (term) =>
        label.includes(term) ||
        desc.includes(term) ||
        keywords.some((kw) => kw.includes(term)),
    );
    if (!allMatch) continue;

    let score = 0;
    if (label === normalized || keywords.includes(normalized)) {
      score = 4;
    } else if (
      label.startsWith(normalized) ||
      keywords.some((kw) => kw.startsWith(normalized))
    ) {
      score = 3;
    } else if (label.includes(normalized)) {
      score = 2;
    } else {
      score = 1;
    }
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}

export function executeSlashCommand(
  editor: Editor,
  id: SlashCommandId,
  range: SlashCommandRange,
): boolean {
  if (!editor.isEditable || editor.isDestroyed) return false;

  const chain = editor.chain().focus().deleteRange(range);

  switch (id) {
    case 'heading1':
      return chain.setHeading({ level: 1 }).run();
    case 'heading2':
      return chain.setHeading({ level: 2 }).run();
    case 'heading3':
      return chain.setHeading({ level: 3 }).run();
    case 'paragraph': {
      if (editor.isActive('bulletList')) {
        return chain.toggleBulletList().setParagraph().run();
      }
      if (editor.isActive('orderedList')) {
        return chain.toggleOrderedList().setParagraph().run();
      }
      if (editor.isActive('blockquote')) {
        return chain.lift('blockquote').setParagraph().run();
      }
      return chain.setParagraph().run();
    }
    case 'bulletList':
      return editor.isActive('bulletList')
        ? chain.run()
        : chain.toggleBulletList().run();
    case 'orderedList':
      return editor.isActive('orderedList')
        ? chain.run()
        : chain.toggleOrderedList().run();
    case 'blockquote':
      return editor.isActive('blockquote')
        ? chain.run()
        : chain.toggleBlockquote().run();
    case 'codeBlock':
      return editor.isActive('codeBlock')
        ? chain.run()
        : chain.toggleCodeBlock().run();
    case 'horizontalRule':
      return chain.setHorizontalRule().run();
  }
}
