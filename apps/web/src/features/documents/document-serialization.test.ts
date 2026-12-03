import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { editorOptions } from '../editor/editor-config';

import {
  computeDocumentStats,
  contentToMarkdown,
  exportDocumentAsJson,
  exportDocumentAsMarkdown,
  markdownToContent,
  parseImportedFile,
  slugifyFilename,
} from './document-serialization';
import { validateDocumentContent } from './local-document';

describe('document serialization and round-trips', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = new Editor({ ...editorOptions });
  });

  afterEach(() => {
    editor.destroy();
  });

  it('round-trips structured Markdown blocks and inline formatting cleanly', () => {
    const sourceMarkdown = [
      '# Quarterly Plan',
      '',
      '## Key Goals',
      '',
      'Ship **bold**, *italic*, ~~strike~~, `inline()`, and [Slate docs](https://example.com/docs).',
      '',
      '### Tasks',
      '',
      '- First item',
      '  - Nested bullet',
      '- Second item',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '> Keep writing close to the text.',
      '',
      '```ts',
      'const ready = true;',
      '```',
      '',
      '---',
      '',
      'Done.',
    ].join('\n');

    const parsed = markdownToContent(sourceMarkdown);
    const validated = validateDocumentContent(parsed, editor.schema);
    editor.commands.setContent(validated);

    const exportedMd = contentToMarkdown(editor.getJSON());
    const reparsed = validateDocumentContent(
      markdownToContent(exportedMd),
      editor.schema,
    );

    expect(reparsed).toEqual(editor.getJSON());
    expect(exportedMd).toContain('# Quarterly Plan');
    expect(exportedMd).toContain('**bold**');
    expect(exportedMd).toContain('*italic*');
    expect(exportedMd).toContain('~~strike~~');
    expect(exportedMd).toContain('`inline()`');
    expect(exportedMd).toContain('[Slate docs](https://example.com/docs)');
    expect(exportedMd).toContain('```ts\nconst ready = true;\n```');
    expect(exportedMd).toContain('---');
  });

  it('clamps deep headings to H3 and strips unsafe link protocols on import', () => {
    const markdown = [
      '##### Deep Heading',
      '',
      'Click [bad](javascript:alert(1)) or [good](https://slate.dev).',
    ].join('\n');

    const imported = parseImportedFile('notes.md', markdown, editor.schema);
    expect(imported.title).toBe('notes');
    editor.commands.setContent(imported.content);
    expect(editor.getHTML()).toContain('<h3>Deep Heading</h3>');
    expect(editor.getHTML()).not.toContain('javascript:');
    expect(editor.getHTML()).toContain('href="https://slate.dev"');
  });

  it('round-trips JSON export and supports v1, v2 workspace, and raw Tiptap JSON imports', () => {
    editor.commands.setContent('<h2>Spec</h2><p>Structured content.</p>');
    const exported = exportDocumentAsJson({
      title: 'System Spec',
      updatedAt: '2026-10-08T00:00:00.000Z',
      content: editor.getJSON(),
    });
    expect(exported.filename).toBe('system-spec.json');
    expect(exported.mimeType).toContain('application/json');

    // v1 LocalDocument format
    const fromV1 = parseImportedFile(
      exported.filename,
      exported.content,
      editor.schema,
    );
    expect(fromV1.title).toBe('System Spec');
    expect(fromV1.content).toEqual(editor.getJSON());

    // v2 LocalWorkspace format -> imports active document
    const v2Payload = JSON.stringify({
      version: 2,
      activeDocumentId: 'doc-2',
      documents: [
        {
          id: 'doc-1',
          title: 'First',
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
          content: { type: 'doc', content: [{ type: 'paragraph' }] },
        },
        {
          id: 'doc-2',
          title: 'Active Workspace Doc',
          createdAt: '2026-10-02T00:00:00.000Z',
          updatedAt: '2026-10-02T00:00:00.000Z',
          content: editor.getJSON(),
        },
      ],
    });
    const fromV2 = parseImportedFile('backup.json', v2Payload, editor.schema);
    expect(fromV2.title).toBe('Active Workspace Doc');
    expect(fromV2.content).toEqual(editor.getJSON());

    // Raw Tiptap doc format
    const fromRaw = parseImportedFile(
      'raw_notes.json',
      JSON.stringify(editor.getJSON()),
      editor.schema,
    );
    expect(fromRaw.title).toBe('raw notes');
    expect(fromRaw.content).toEqual(editor.getJSON());
  });

  it('exports empty documents cleanly and rejects invalid JSON files', () => {
    const emptyMd = exportDocumentAsMarkdown({
      title: '   ',
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    expect(emptyMd.filename).toBe('untitled-document.md');
    expect(emptyMd.content).toBe('');

    expect(() =>
      parseImportedFile('broken.json', '{not-json', editor.schema),
    ).toThrow();
    expect(() =>
      parseImportedFile(
        'bad-node.json',
        JSON.stringify({
          type: 'doc',
          content: [{ type: 'unsupportedWidget' }],
        }),
        editor.schema,
      ),
    ).toThrow();
  });

  it('computes accurate word/character counts and filename slugs', () => {
    expect(computeDocumentStats('', '')).toEqual({ words: 0, characters: 0 });
    expect(
      computeDocumentStats('Hello world\nNext line', 'Hello worldNext line'),
    ).toEqual({
      words: 4,
      characters: 20,
    });
    expect(slugifyFilename('Q4 Roadmap: Final!', '.md')).toBe(
      'q4-roadmap-final.md',
    );
    expect(slugifyFilename('!!!', 'json')).toBe('untitled-document.json');
  });
});
