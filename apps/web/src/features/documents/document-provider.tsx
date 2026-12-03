'use client';

import type { Editor, JSONContent } from '@tiptap/core';
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useCollab } from '../collaboration/collab-provider';

import {
  downloadTextFile,
  exportDocumentAsJson,
  exportDocumentAsMarkdown,
  type DocumentStats,
} from './document-serialization';
import type { LocalAutosave, SaveState } from './local-autosave';
import {
  DEFAULT_DOCUMENT_TITLE,
  EMPTY_DOCUMENT_CONTENT,
  normalizeDocumentTitle,
} from './local-document';
import type {
  WorkspaceAutosave,
  WorkspaceSnapshot,
} from './workspace-autosave';
import type { WorkspaceDocumentMeta } from './workspace-store';

export type DocumentState = {
  activeDocumentId: string | null;
  title: string;
  documents: WorkspaceDocumentMeta[];
  save: SaveState;
  stats: DocumentStats;
  importError: string | null;
};

export type DocumentActions = {
  setTitle: (title: string) => void;
  updateTitle: (title: string) => void;
  setSave: (state: SaveState) => void;
  setStats: (stats: DocumentStats) => void;
  setImportError: (message: string | null) => void;
  applyWorkspaceSnapshot: (snapshot: WorkspaceSnapshot) => void;
  register: (autosave: LocalAutosave | null) => void;
  registerWorkspace: (autosave: WorkspaceAutosave | null) => void;
  registerEditor: (editor: Editor | null) => void;
  getAutosave: () => LocalAutosave | null;
  getWorkspaceAutosave: () => WorkspaceAutosave | null;
  getEditor: () => Editor | null;
  createDocument: (options?: { title?: string; content?: JSONContent }) => void;
  selectDocument: (id: string) => void;
  renameDocument: (id: string, title: string) => void;
  duplicateDocument: (id: string) => void;
  deleteDocument: (id: string) => void;
  importDocument: (filename: string, raw: string) => boolean;
  exportMarkdown: (overrideTitle?: string) => void;
  exportJson: (overrideTitle?: string) => void;
  getActiveSeed: () => { title: string; content: JSONContent } | null;
  focusEditor: () => void;
};

const EMPTY_STATS: DocumentStats = { words: 0, characters: 0 };

const StateContext = createContext<DocumentState>({
  activeDocumentId: null,
  title: DEFAULT_DOCUMENT_TITLE,
  documents: [],
  save: { kind: 'loading' },
  stats: EMPTY_STATS,
  importError: null,
});

const ActionsContext = createContext<DocumentActions | null>(null);

export function DocumentProvider({ children }: { children: ReactNode }) {
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [title, setTitle] = useState(DEFAULT_DOCUMENT_TITLE);
  const [documents, setDocuments] = useState<WorkspaceDocumentMeta[]>([]);
  const [save, setSave] = useState<SaveState>({ kind: 'loading' });
  const [stats, setStats] = useState<DocumentStats>(EMPTY_STATS);
  const [importError, setImportError] = useState<string | null>(null);

  const autosave = useRef<LocalAutosave | null>(null);
  const workspaceAutosave = useRef<WorkspaceAutosave | null>(null);
  const pendingActionRef = useRef<((ws: WorkspaceAutosave) => void) | null>(
    null,
  );
  const editorRef = useRef<Editor | null>(null);
  const titleRef = useRef<string>(title);

  const actions = useMemo<DocumentActions>(
    () => ({
      setTitle: (nextTitle: string) => {
        titleRef.current = nextTitle;
        setTitle(nextTitle);
      },
      updateTitle: (nextTitle: string) => {
        if (workspaceAutosave.current) {
          workspaceAutosave.current.setTitle(nextTitle);
        } else {
          titleRef.current = nextTitle;
          setTitle(nextTitle);
        }
      },
      setSave,
      setStats,
      setImportError,
      applyWorkspaceSnapshot: (snapshot: WorkspaceSnapshot) => {
        titleRef.current = snapshot.title;
        setActiveDocumentId(snapshot.activeDocumentId);
        setTitle(snapshot.title);
        setDocuments(snapshot.documents);
      },
      register: (value: LocalAutosave | null) => {
        autosave.current = value;
      },
      registerWorkspace: (value: WorkspaceAutosave | null) => {
        workspaceAutosave.current = value;
        autosave.current = value;
        if (value && pendingActionRef.current) {
          const queued = pendingActionRef.current;
          pendingActionRef.current = null;
          queued(value);
        }
      },
      registerEditor: (editor: Editor | null) => {
        editorRef.current = editor;
      },
      getAutosave: () => autosave.current,
      getWorkspaceAutosave: () => workspaceAutosave.current,
      getEditor: () => editorRef.current,
      createDocument: (options) => {
        setImportError(null);
        if (workspaceAutosave.current) {
          workspaceAutosave.current.createDocument(options);
        } else {
          pendingActionRef.current = (ws) => ws.createDocument(options);
        }
      },
      selectDocument: (id: string) => {
        setImportError(null);
        if (workspaceAutosave.current) {
          workspaceAutosave.current.selectDocument(id);
        } else {
          pendingActionRef.current = (ws) => ws.selectDocument(id);
        }
      },
      renameDocument: (id: string, nextTitle: string) => {
        if (workspaceAutosave.current) {
          workspaceAutosave.current.renameDocument(id, nextTitle);
        } else {
          pendingActionRef.current = (ws) => ws.renameDocument(id, nextTitle);
        }
      },
      duplicateDocument: (id: string) => {
        setImportError(null);
        if (workspaceAutosave.current) {
          workspaceAutosave.current.duplicateDocument(id);
        } else {
          pendingActionRef.current = (ws) => ws.duplicateDocument(id);
        }
      },
      deleteDocument: (id: string) => {
        setImportError(null);
        if (workspaceAutosave.current) {
          workspaceAutosave.current.deleteDocument(id);
        } else {
          pendingActionRef.current = (ws) => ws.deleteDocument(id);
        }
      },
      importDocument: (filename: string, raw: string) => {
        const runImport = (ws: WorkspaceAutosave) => {
          try {
            ws.importDocument(filename, raw);
            setImportError(null);
            return true;
          } catch (error) {
            const message =
              error instanceof Error && error.message
                ? error.message
                : 'Could not import that file.';
            setImportError(`Import failed: ${message}`);
            return false;
          }
        };
        if (workspaceAutosave.current) {
          return runImport(workspaceAutosave.current);
        }
        pendingActionRef.current = (ws) => {
          runImport(ws);
        };
        return true;
      },
      exportMarkdown: (overrideTitle?: string) => {
        const editor = editorRef.current;
        const ws = workspaceAutosave.current;
        const docTitle = normalizeDocumentTitle(
          overrideTitle ??
            ws?.getActiveDocument().title ??
            titleRef.current ??
            DEFAULT_DOCUMENT_TITLE,
        );
        const content =
          editor && !editor.isDestroyed
            ? editor.getJSON()
            : (ws?.getActiveDocument().content ?? EMPTY_DOCUMENT_CONTENT);
        const exported = exportDocumentAsMarkdown({ title: docTitle, content });
        downloadTextFile(
          exported.content,
          exported.filename,
          exported.mimeType,
        );
      },
      exportJson: (overrideTitle?: string) => {
        const editor = editorRef.current;
        const ws = workspaceAutosave.current;
        const active = ws?.getActiveDocument();
        const docTitle = normalizeDocumentTitle(
          overrideTitle ??
            active?.title ??
            titleRef.current ??
            DEFAULT_DOCUMENT_TITLE,
        );
        const content =
          editor && !editor.isDestroyed
            ? editor.getJSON()
            : (active?.content ?? EMPTY_DOCUMENT_CONTENT);
        const exported = exportDocumentAsJson({
          title: docTitle,
          updatedAt: active?.updatedAt ?? new Date().toISOString(),
          content,
        });
        downloadTextFile(
          exported.content,
          exported.filename,
          exported.mimeType,
        );
      },
      getActiveSeed: () => {
        const editor = editorRef.current;
        const ws = workspaceAutosave.current;
        const active = ws?.getActiveDocument();
        const content =
          editor && !editor.isDestroyed ? editor.getJSON() : active?.content;
        if (!content) return null;
        return {
          title: normalizeDocumentTitle(
            active?.title ?? titleRef.current ?? DEFAULT_DOCUMENT_TITLE,
          ),
          content,
        };
      },
      focusEditor: () => {
        const editor = editorRef.current;
        if (editor && !editor.isDestroyed) {
          editor.commands.focus();
        }
      },
    }),
    [],
  );

  const state = useMemo<DocumentState>(
    () => ({
      activeDocumentId,
      title,
      documents,
      save,
      stats,
      importError,
    }),
    [activeDocumentId, title, documents, save, stats, importError],
  );

  return (
    <ActionsContext value={actions}>
      <StateContext value={state}>{children}</StateContext>
    </ActionsContext>
  );
}

export function useDocumentActions() {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('DocumentProvider is required');
  return actions;
}

export function useDocumentState() {
  return useContext(StateContext);
}

export function DocumentTitle() {
  const { title } = useDocumentState();
  const collab = useCollab();
  const raw = collab.isActive ? collab.title : title;
  return normalizeDocumentTitle(raw);
}
