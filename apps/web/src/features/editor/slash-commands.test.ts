import { Editor } from '@tiptap/core';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { editorOptions } from './editor-config';
import {
  SLASH_COMMANDS,
  detectSlashCommand,
  executeSlashCommand,
  filterSlashCommands,
  type SlashCommandId,
} from './slash-commands';
import { SlashMenu } from './slash-menu';

describe('slash command detection and filtering', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = new Editor({ ...editorOptions });
  });

  afterEach(() => {
    editor.destroy();
  });

  it('detects / at line start and after whitespace, and ignores mid-word or code blocks', () => {
    // At start of line
    editor.commands.insertContent('/');
    expect(detectSlashCommand(editor.state)).toEqual({
      query: '',
      range: { from: 1, to: 2 },
    });

    // With query
    editor.commands.insertContent('h2');
    expect(detectSlashCommand(editor.state)).toEqual({
      query: 'h2',
      range: { from: 1, to: 4 },
    });

    // After whitespace
    editor.commands.setContent('<p>Intro /code</p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(detectSlashCommand(editor.state)).toEqual({
      query: 'code',
      range: { from: 7, to: 12 },
    });

    // Mid-word / URL should NOT trigger
    editor.commands.setContent('<p>a/b</p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(detectSlashCommand(editor.state)).toBeNull();

    editor.commands.setContent('<p>https://example.com</p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(detectSlashCommand(editor.state)).toBeNull();

    // Space right after / dismisses trigger
    editor.commands.setContent('<p></p>');
    editor.view.dispatch(editor.state.tr.insertText('/ ', 1));
    expect(detectSlashCommand(editor.state)).toBeNull();

    // Non-collapsed selection should NOT trigger
    editor.commands.setContent('<p>/h1</p>');
    editor.commands.setTextSelection({ from: 1, to: 4 });
    expect(detectSlashCommand(editor.state)).toBeNull();

    // Read-only editor should NOT trigger
    editor.commands.setTextSelection(4);
    expect(detectSlashCommand(editor.state, false)).toBeNull();

    // Inside code block should NOT trigger
    editor.commands.setContent('<pre><code>/h1</code></pre>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(detectSlashCommand(editor.state)).toBeNull();
  });

  it('filters commands by label, keyword, and description with exact/prefix ranking', () => {
    expect(filterSlashCommands('')).toHaveLength(SLASH_COMMANDS.length);
    expect(filterSlashCommands('h1')[0]?.id).toBe('heading1');
    expect(filterSlashCommands('heading').map((item) => item.id)).toEqual([
      'heading1',
      'heading2',
      'heading3',
    ]);
    expect(filterSlashCommands('bullet')[0]?.id).toBe('bulletList');
    expect(filterSlashCommands('ordered')[0]?.id).toBe('orderedList');
    expect(filterSlashCommands('quote')[0]?.id).toBe('blockquote');
    expect(filterSlashCommands('code')[0]?.id).toBe('codeBlock');
    expect(filterSlashCommands('hr')[0]?.id).toBe('horizontalRule');
    expect(filterSlashCommands('p')[0]?.id).toBe('paragraph');
    expect(filterSlashCommands('nonexistent-xyz')).toEqual([]);
  });

  it.each<[SlashCommandId, string, string]>([
    ['heading1', '/h1', '<h1>'],
    ['heading2', '/h2', '<h2>'],
    ['heading3', '/h3', '<h3>'],
    ['paragraph', '/p', '<p>'],
    ['bulletList', '/bullet', '<ul>'],
    ['orderedList', '/ordered', '<ol>'],
    ['blockquote', '/quote', '<blockquote>'],
    ['codeBlock', '/code', '<pre><code>'],
    ['horizontalRule', '/hr', '<hr>'],
  ])(
    'executes %s cleanly, removing %s and producing %s',
    (commandId, token, expectedHtml) => {
      if (commandId === 'paragraph') {
        editor.commands.setContent(`<h2>${token}</h2>`);
        // Place cursor at end of the heading node (before TrailingNode paragraph).
        editor.commands.setTextSelection(1 + token.length);
      } else {
        editor.commands.setContent(`<p>${token}</p>`);
        editor.commands.setTextSelection(1 + token.length);
      }
      const match = detectSlashCommand(editor.state);
      expect(match).not.toBeNull();

      const ok = executeSlashCommand(editor, commandId, match!.range);
      expect(ok).toBe(true);
      expect(editor.getText()).not.toContain(token);
      expect(editor.getHTML()).toContain(expectedHtml);
    },
  );

  it('preserves preceding text when triggered after whitespace', () => {
    editor.commands.setContent('<p>Summary /h2</p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    const match = detectSlashCommand(editor.state);
    expect(match).not.toBeNull();

    executeSlashCommand(editor, 'heading2', match!.range);
    expect(editor.getHTML()).toContain('<h2>Summary </h2>');
  });
});

describe('SlashMenu keyboard and mouse interaction', () => {
  let editor: Editor;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    const editorHost = document.createElement('div');
    container.append(editorHost);
    editor = new Editor({
      ...editorOptions,
      element: editorHost,
    });
    const menuHost = document.createElement('div');
    container.append(menuHost);
    root = createRoot(menuHost);
    await act(async () => {
      root.render(createElement(SlashMenu, { editor }));
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    editor.destroy();
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function listbox() {
    return container.querySelector<HTMLDivElement>(
      '[role="listbox"][aria-label="Insert block"]',
    );
  }

  it('navigates with ArrowDown/ArrowUp, executes on Enter, and removes /query cleanly', async () => {
    await act(async () => {
      editor.view.dom.focus();
      editor.commands.insertContent('/head');
    });

    const menu = listbox();
    expect(menu).not.toBeNull();
    const options =
      menu!.querySelectorAll<HTMLButtonElement>('[role="option"]');
    expect(options).toHaveLength(3);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');

    // ArrowDown -> Heading 2
    await act(async () => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    });
    expect(
      listbox()
        ?.querySelectorAll('[role="option"]')[1]
        ?.getAttribute('aria-selected'),
    ).toBe('true');

    // ArrowUp -> back to Heading 1, then ArrowDown -> Heading 2
    await act(async () => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
      );
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    });

    // Enter executes Heading 2 and removes /head
    await act(async () => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(listbox()).toBeNull();
    expect(editor.getHTML()).toContain('<h2></h2>');
    expect(editor.getText().trim()).toBe('');
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it('dismisses on Escape without removing typed text and executes on mouse click', async () => {
    await act(async () => {
      editor.view.dom.focus();
      editor.commands.insertContent('/quote');
    });
    expect(listbox()).not.toBeNull();

    await act(async () => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(listbox()).toBeNull();
    expect(editor.getText()).toBe('/quote');

    // Start a fresh slash command and click option
    await act(async () => {
      editor.commands.setContent('<p>/bullet</p>');
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    const option =
      listbox()?.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option).toBeTruthy();
    await act(async () => {
      option?.click();
    });
    expect(listbox()).toBeNull();
    expect(editor.getHTML()).toContain('<ul>');
    expect(editor.getText().trim()).toBe('');
  });
});
