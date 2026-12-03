import { Editor } from '@tiptap/core';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CollabProvider } from '../collaboration/collab-provider';
import { editorOptions } from '../editor/editor-config';
import { WorkspaceShell } from '../workspaces/workspace-shell';

import { DocumentCanvas } from './document-canvas';
import { DocumentProvider } from './document-provider';
import type { SaveState } from './local-autosave';
import { DEFAULT_DOCUMENT_TITLE, DOCUMENT_STORAGE_KEY } from './local-document';
import {
  WORKSPACE_AUTOSAVE_DELAY,
  startWorkspaceAutosave,
  type WorkspaceAutosave,
  type WorkspaceSnapshot,
} from './workspace-autosave';
import {
  WORKSPACE_STORAGE_KEY,
  addDocumentToWorkspace,
  createInitialWorkspace,
  deleteDocumentFromWorkspace,
  duplicateDocumentInWorkspace,
  filterWorkspaceDocuments,
  getActiveDocument,
  listWorkspaceDocumentMeta,
  migrateV1ToWorkspace,
  readLocalWorkspace,
  updateDocumentInWorkspace,
} from './workspace-store';

describe('workspace store pure operations', () => {
  it('supports create, update, duplicate, sort, search, and delete keeping >= 1 document', () => {
    let ws = createInitialWorkspace('2026-10-01T10:00:00.000Z');
    const firstId = ws.activeDocumentId;
    expect(ws.documents).toHaveLength(1);
    expect(getActiveDocument(ws).title).toBe(DEFAULT_DOCUMENT_TITLE);

    ws = updateDocumentInWorkspace(ws, firstId, {
      title: 'Architecture Notes',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'CRDT sync design' }],
          },
        ],
      },
      updatedAt: '2026-10-01T11:00:00.000Z',
    });

    const added = addDocumentToWorkspace(ws, {
      title: 'Release Checklist',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Verify build gates' }],
          },
        ],
      },
      now: '2026-10-02T12:00:00.000Z',
    });
    ws = added.workspace;
    expect(ws.activeDocumentId).toBe(added.created.id);

    const dup = duplicateDocumentInWorkspace(
      ws,
      firstId,
      '2026-10-03T12:00:00.000Z',
    );
    expect(dup).not.toBeNull();
    ws = dup!.workspace;
    expect(dup!.duplicated.title).toBe('Architecture Notes (copy)');
    expect(ws.activeDocumentId).toBe(dup!.duplicated.id);

    // Sorted by updatedAt descending
    const meta = listWorkspaceDocumentMeta(ws);
    expect(meta.map((doc) => doc.title)).toEqual([
      'Architecture Notes (copy)',
      'Release Checklist',
      'Architecture Notes',
    ]);
    expect(meta[1]?.preview).toBe('Verify build gates');

    // Search matches both title and preview
    expect(filterWorkspaceDocuments(meta, 'checklist')).toHaveLength(1);
    expect(filterWorkspaceDocuments(meta, 'crdt')).toHaveLength(2);
    expect(filterWorkspaceDocuments(meta, '')).toHaveLength(3);

    // Deleting active doc selects next most recently updated doc
    ws = deleteDocumentFromWorkspace(ws, dup!.duplicated.id);
    expect(ws.documents).toHaveLength(2);
    expect(ws.activeDocumentId).toBe(added.created.id);

    // Deleting all remaining docs always keeps at least 1 fresh blank doc
    ws = deleteDocumentFromWorkspace(ws, added.created.id);
    expect(ws.documents).toHaveLength(1);
    ws = deleteDocumentFromWorkspace(ws, firstId, '2026-10-04T00:00:00.000Z');
    expect(ws.documents).toHaveLength(1);
    expect(getActiveDocument(ws).title).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(getActiveDocument(ws).id).not.toBe(firstId);
  });

  it('migrates v1 local document into a v2 workspace record', () => {
    const migrated = migrateV1ToWorkspace(
      {
        version: 1,
        title: 'Legacy Doc',
        updatedAt: '2026-09-15T08:30:00.000Z',
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Migrated text' }],
            },
          ],
        },
      },
      'doc-migrated',
    );
    expect(migrated.version).toBe(2);
    expect(migrated.activeDocumentId).toBe('doc-migrated');
    expect(migrated.documents).toHaveLength(1);
    expect(migrated.documents[0]?.title).toBe('Legacy Doc');
    expect(migrated.documents[0]?.createdAt).toBe('2026-09-15T08:30:00.000Z');
  });
});

describe('workspace autosave and v1 migration', () => {
  let editor: Editor;
  let autosave: WorkspaceAutosave;
  let states: SaveState[];
  let snapshots: WorkspaceSnapshot[];
  let lastStats: { words: number; characters: number };

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    states = [];
    snapshots = [];
    lastStats = { words: 0, characters: 0 };
    editor = new Editor({ ...editorOptions, editable: false });
  });

  afterEach(() => {
    autosave?.stop();
    editor.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function start(storage = () => localStorage) {
    autosave = startWorkspaceAutosave({
      editor,
      storage,
      onState: (state) => states.push(state),
      onWorkspace: (snapshot) => snapshots.push(snapshot),
      onStats: (stats) => {
        lastStats = stats;
      },
    });
  }

  it('migrates an existing v1 document into v2 storage and preserves undo cleanliness', () => {
    localStorage.setItem(
      DOCUMENT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        title: 'Field Notes',
        updatedAt: '2026-10-07T12:00:00.000Z',
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Migrated body copy' }],
            },
          ],
        },
      }),
    );

    start();
    expect(editor.getText()).toBe('Migrated body copy');
    expect(editor.can().undo()).toBe(false);
    expect(states.at(-1)).toEqual({ kind: 'saved' });
    expect(lastStats).toEqual({ words: 3, characters: 18 });

    const storedV2 = readLocalWorkspace(
      localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '',
      editor.schema,
    );
    expect(storedV2.documents).toHaveLength(1);
    expect(storedV2.documents[0]?.title).toBe('Field Notes');
  });

  it('switches documents, flushes pending edits, and isolates undo history per document', () => {
    start();
    autosave.setTitle('Doc One');
    editor.commands.insertContent('Alpha content');

    const docOneId = autosave.getActiveDocument().id;
    const docTwo = autosave.createDocument({ title: 'Doc Two' });
    expect(editor.getText()).toBe('');
    expect(editor.can().undo()).toBe(false);

    editor.commands.insertContent('Beta content');
    expect(lastStats).toEqual({ words: 2, characters: 12 });

    autosave.selectDocument(docOneId);
    expect(editor.getText()).toBe('Alpha content');
    expect(editor.can().undo()).toBe(false);
    expect(snapshots.at(-1)?.title).toBe('Doc One');

    autosave.selectDocument(docTwo.id);
    expect(editor.getText()).toBe('Beta content');

    autosave.renameDocument(docTwo.id, 'Doc Two Renamed');
    expect(snapshots.at(-1)?.title).toBe('Doc Two Renamed');

    const duplicated = autosave.duplicateDocument(docTwo.id);
    expect(duplicated?.title).toBe('Doc Two Renamed (copy)');
    expect(editor.getText()).toBe('Beta content');

    autosave.deleteDocument(duplicated!.id);
    expect(autosave.getWorkspace().documents).toHaveLength(2);
  });

  it('recovers from write quota failure via retry flush and detects cross-tab conflict', () => {
    start();
    const writeSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      });

    editor.commands.insertContent('Important draft');
    vi.advanceTimersByTime(WORKSPACE_AUTOSAVE_DELAY);
    expect(states.at(-1)).toEqual({ kind: 'error', reason: 'write' });

    writeSpy.mockRestore();
    autosave.flush();
    expect(states.at(-1)).toEqual({ kind: 'saved' });
    expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).toContain(
      'Important draft',
    );

    // Simulate competing write from another tab
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: WORKSPACE_STORAGE_KEY,
        newValue: '{"external":true}',
      }),
    );
    expect(states.at(-1)).toEqual({ kind: 'error', reason: 'conflict' });
  });

  it('imports Markdown into a new workspace document', () => {
    start();
    const imported = autosave.importDocument(
      'sprint-plan.md',
      '# Sprint 12\n\n- Ship workspace\n- Ship collaboration',
    );
    expect(imported.title).toBe('sprint plan');
    expect(editor.getHTML()).toContain('<h1>Sprint 12</h1>');
    expect(editor.getHTML()).toContain('<ul>');
    expect(autosave.getWorkspace().documents).toHaveLength(2);
  });
});

describe('workspace UI integration', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mountApp() {
    await act(async () => {
      root.render(
        createElement(
          DocumentProvider,
          null,
          createElement(
            CollabProvider,
            null,
            createElement(WorkspaceShell, null, createElement(DocumentCanvas)),
          ),
        ),
      );
    });
  }

  it('edits document title, creates/switches documents, and runs Cmd/Ctrl+K command palette', async () => {
    await mountApp();

    const titleField = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Document title"]',
    );
    expect(titleField).not.toBeNull();

    // Create a second document via sidebar button
    const newDocBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('New document'),
    );
    expect(newDocBtn).not.toBeUndefined();
    await act(async () => {
      newDocBtn?.click();
    });

    const docItems = container.querySelectorAll('aside ul li');
    expect(docItems.length).toBe(2);

    // Open Command Palette via Ctrl+K and toggle theme
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'k',
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });

    const dialog = container.querySelector(
      '[role="dialog"][aria-label="Command palette"]',
    );
    expect(dialog).not.toBeNull();

    const toggleThemeOption = Array.from(
      dialog!.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((option) => option.textContent?.includes('theme'));
    expect(toggleThemeOption).not.toBeUndefined();

    await act(async () => {
      toggleThemeOption?.click();
    });
    expect(['dark', 'light']).toContain(document.documentElement.dataset.theme);
    expect(
      container.querySelector('[role="dialog"][aria-label="Command palette"]'),
    ).toBeNull();
  });
});
