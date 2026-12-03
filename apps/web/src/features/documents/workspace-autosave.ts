import type { Editor, JSONContent } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';

import {
  computeDocumentStats,
  parseImportedFile,
  type DocumentStats,
} from './document-serialization';
import type { LocalAutosave, SaveState } from './local-autosave';
import {
  DOCUMENT_STORAGE_KEY,
  normalizeDocumentTitle,
  readLocalDocument,
  type LocalDocument,
} from './local-document';
import {
  WORKSPACE_STORAGE_KEY,
  addDocumentToWorkspace,
  createInitialWorkspace,
  deleteDocumentFromWorkspace,
  duplicateDocumentInWorkspace,
  getActiveDocument,
  listWorkspaceDocumentMeta,
  migrateV1ToWorkspace,
  readLocalWorkspace,
  updateDocumentInWorkspace,
  type LocalWorkspace,
  type WorkspaceDocument,
  type WorkspaceDocumentMeta,
} from './workspace-store';

export const WORKSPACE_AUTOSAVE_DELAY = 500;

export type WorkspaceSnapshot = {
  activeDocumentId: string;
  title: string;
  documents: WorkspaceDocumentMeta[];
};

export type WorkspaceAutosave = LocalAutosave & {
  setTitle: (title: string) => void;
  createDocument: (options?: {
    title?: string;
    content?: JSONContent;
  }) => WorkspaceDocument;
  selectDocument: (id: string) => void;
  renameDocument: (id: string, title: string) => void;
  duplicateDocument: (id: string) => WorkspaceDocument | null;
  deleteDocument: (id: string) => void;
  importDocument: (filename: string, raw: string) => WorkspaceDocument;
  getActiveDocument: () => WorkspaceDocument;
  getWorkspace: () => LocalWorkspace;
};

type StartWorkspaceAutosaveOptions = {
  editor: Editor;
  storage: () => Storage;
  onState: (state: SaveState) => void;
  onWorkspace: (snapshot: WorkspaceSnapshot) => void;
  onStats?: (stats: DocumentStats) => void;
};

export function startWorkspaceAutosave({
  editor,
  storage,
  onState,
  onWorkspace,
  onStats,
}: StartWorkspaceAutosaveOptions): WorkspaceAutosave {
  let local: Storage | undefined;
  let workspace: LocalWorkspace = createInitialWorkspace();
  let activeTitleDraft: string = getActiveDocument(workspace).title;
  let expectedRaw: string | null = null;
  let storedRaw: string | null = null;
  let dirty = false;
  let blocked = false;
  let switching = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastState = '';

  function report(state: SaveState) {
    const key = JSON.stringify(state);
    if (key === lastState) return;
    lastState = key;
    onState(state);
  }

  function emitStats() {
    if (!onStats || editor.isDestroyed) return;
    onStats(
      computeDocumentStats(
        editor.getText({ blockSeparator: ' ' }),
        editor.state.doc.textContent,
      ),
    );
  }

  function emitWorkspace() {
    onWorkspace({
      activeDocumentId: workspace.activeDocumentId,
      title: activeTitleDraft,
      documents: listWorkspaceDocumentMeta(workspace),
    });
  }

  function syncActiveIntoWorkspace(timestamp = new Date().toISOString()) {
    workspace = updateDocumentInWorkspace(
      workspace,
      workspace.activeDocumentId,
      {
        title: normalizeDocumentTitle(activeTitleDraft),
        content: editor.getJSON(),
        updatedAt: timestamp,
      },
    );
  }

  function getDraft(): LocalDocument {
    return {
      version: 1,
      title: normalizeDocumentTitle(activeTitleDraft),
      updatedAt: new Date().toISOString(),
      content: editor.getJSON(),
    };
  }

  function conflict(raw: string | null) {
    blocked = true;
    storedRaw = raw;
    clearTimeout(timer);
    report({ kind: 'error', reason: 'conflict' });
  }

  function persistWorkspace(): boolean {
    if (blocked || !local) return false;
    try {
      const current = local.getItem(WORKSPACE_STORAGE_KEY);
      if (current !== expectedRaw) {
        conflict(current);
        return false;
      }
      const raw = JSON.stringify(workspace);
      local.setItem(WORKSPACE_STORAGE_KEY, raw);
      expectedRaw = raw;
      storedRaw = raw;
      dirty = false;
      report({ kind: 'saved' });
      return true;
    } catch {
      report({ kind: 'error', reason: 'write' });
      return false;
    }
  }

  function flush() {
    clearTimeout(timer);
    if (!dirty || blocked || !local) return;
    syncActiveIntoWorkspace();
    if (persistWorkspace()) {
      emitWorkspace();
    }
  }

  function scheduleSave() {
    dirty = true;
    if (blocked) return;
    clearTimeout(timer);
    report({ kind: 'saving' });
    timer = setTimeout(flush, WORKSPACE_AUTOSAVE_DELAY);
  }

  function loadContentFresh(content: JSONContent) {
    if (editor.isDestroyed) return;
    switching = true;
    try {
      const docNode = editor.schema.nodeFromJSON(content);
      const nextState = EditorState.create({
        doc: docNode,
        plugins: editor.state.plugins,
      });
      editor.view.updateState(nextState);
      // Dispatch a non-history transaction so useEditorState subscribers sync.
      editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
    } finally {
      switching = false;
    }
    emitStats();
  }

  function restoreInitialContent(content: JSONContent) {
    switching = true;
    try {
      const restored = editor
        .chain()
        .setContent(content, {
          emitUpdate: false,
          errorOnInvalidContent: true,
        })
        .setMeta('addToHistory', false)
        .run();
      if (!restored) throw new Error('Document restoration failed');
    } finally {
      switching = false;
    }
  }

  // Initial load with seamless v1 -> v2 migration
  let rawV2: string | null = null;
  let rawV1: string | null = null;

  try {
    local = storage();
    rawV2 = local.getItem(WORKSPACE_STORAGE_KEY);
    rawV1 = rawV2 === null ? local.getItem(DOCUMENT_STORAGE_KEY) : null;
  } catch {
    blocked = true;
    report({ kind: 'error', reason: 'unavailable' });
  }

  if (!blocked && rawV2 !== null) {
    expectedRaw = rawV2;
    storedRaw = rawV2;
    try {
      workspace = readLocalWorkspace(rawV2, editor.schema);
      const active = getActiveDocument(workspace);
      restoreInitialContent(active.content);
      activeTitleDraft = active.title;
      report({ kind: 'saved' });
    } catch {
      blocked = true;
      report({ kind: 'error', reason: 'invalid' });
    }
  } else if (!blocked && rawV1 !== null) {
    storedRaw = rawV1;
    try {
      const v1 = readLocalDocument(rawV1, editor.schema);
      workspace = migrateV1ToWorkspace(v1);
      const active = getActiveDocument(workspace);
      restoreInitialContent(active.content);
      activeTitleDraft = active.title;

      // Persist the migrated v2 store; leave v1 untouched until v2 succeeds.
      try {
        const serialized = JSON.stringify(workspace);
        local?.setItem(WORKSPACE_STORAGE_KEY, serialized);
        expectedRaw = serialized;
        storedRaw = serialized;
        report({ kind: 'saved' });
      } catch {
        dirty = true;
        report({ kind: 'error', reason: 'write' });
      }
    } catch {
      // Preserve invalid v1 record untouched for user recovery download.
      blocked = true;
      report({ kind: 'error', reason: 'invalid' });
    }
  } else if (!blocked) {
    report({ kind: 'idle' });
  }

  editor.setEditable(true);
  emitWorkspace();
  emitStats();

  function changed() {
    if (switching) return;
    emitStats();
    scheduleSave();
  }

  function hidden() {
    if (document.visibilityState === 'hidden') flush();
  }

  function storageChanged(event: StorageEvent) {
    if (!local) return;
    if (event.storageArea !== null && event.storageArea !== local) return;
    if (event.key === WORKSPACE_STORAGE_KEY || event.key === null) {
      if (event.newValue !== expectedRaw) {
        conflict(event.newValue);
      }
    }
  }

  editor.on('update', changed);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('storage', storageChanged);

  function commitImmediate() {
    clearTimeout(timer);
    if (blocked || !local) {
      dirty = true;
      emitWorkspace();
      return;
    }
    dirty = true;
    persistWorkspace();
    emitWorkspace();
  }

  return {
    flush,
    getDraft,
    getStoredData: () => storedRaw,
    getActiveDocument: () => {
      const current = getActiveDocument(workspace);
      return {
        ...current,
        title: normalizeDocumentTitle(activeTitleDraft),
        content: editor.isDestroyed ? current.content : editor.getJSON(),
      };
    },
    getWorkspace: () => workspace,
    setTitle(nextTitle: string) {
      const sanitized = nextTitle.replace(/[\r\n]+/g, ' ').slice(0, 1000);
      if (sanitized === activeTitleDraft) return;
      activeTitleDraft = sanitized;
      workspace = updateDocumentInWorkspace(
        workspace,
        workspace.activeDocumentId,
        {
          title: normalizeDocumentTitle(sanitized),
          updatedAt: new Date().toISOString(),
        },
      );
      emitWorkspace();
      scheduleSave();
    },
    createDocument(options) {
      if (dirty) {
        syncActiveIntoWorkspace();
      }
      const { workspace: next, created } = addDocumentToWorkspace(
        workspace,
        options,
      );
      workspace = next;
      activeTitleDraft = created.title;
      loadContentFresh(created.content);
      commitImmediate();
      return created;
    },
    selectDocument(id: string) {
      if (id === workspace.activeDocumentId) return;
      const target = workspace.documents.find((doc) => doc.id === id);
      if (!target) return;
      if (dirty) {
        syncActiveIntoWorkspace();
      }
      workspace = {
        ...workspace,
        activeDocumentId: target.id,
      };
      activeTitleDraft = target.title;
      loadContentFresh(target.content);
      if (expectedRaw !== null || dirty) {
        commitImmediate();
      } else {
        emitWorkspace();
      }
    },
    renameDocument(id: string, nextTitle: string) {
      const normalized = normalizeDocumentTitle(nextTitle);
      if (dirty) {
        syncActiveIntoWorkspace();
      }
      workspace = updateDocumentInWorkspace(workspace, id, {
        title: normalized,
        updatedAt: new Date().toISOString(),
      });
      if (id === workspace.activeDocumentId) {
        activeTitleDraft = normalized;
      }
      commitImmediate();
    },
    duplicateDocument(id: string) {
      if (dirty) {
        syncActiveIntoWorkspace();
      }
      const result = duplicateDocumentInWorkspace(workspace, id);
      if (!result) return null;
      workspace = result.workspace;
      activeTitleDraft = result.duplicated.title;
      loadContentFresh(result.duplicated.content);
      commitImmediate();
      return result.duplicated;
    },
    deleteDocument(id: string) {
      if (dirty && id !== workspace.activeDocumentId) {
        syncActiveIntoWorkspace();
      }
      const prevActiveId = workspace.activeDocumentId;
      workspace = deleteDocumentFromWorkspace(workspace, id);
      const active = getActiveDocument(workspace);
      if (active.id !== prevActiveId || id === prevActiveId) {
        activeTitleDraft = active.title;
        loadContentFresh(active.content);
      }
      commitImmediate();
    },
    importDocument(filename: string, raw: string) {
      const parsed = parseImportedFile(filename, raw, editor.schema);
      if (dirty) {
        syncActiveIntoWorkspace();
      }
      const { workspace: next, created } = addDocumentToWorkspace(workspace, {
        title: parsed.title,
        content: parsed.content,
      });
      workspace = next;
      activeTitleDraft = created.title;
      loadContentFresh(created.content);
      commitImmediate();
      return created;
    },
    stop() {
      flush();
      clearTimeout(timer);
      editor.off('update', changed);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('storage', storageChanged);
    },
  };
}
