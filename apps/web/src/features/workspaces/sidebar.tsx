'use client';

import {
  Copy,
  CopyPlus,
  Download,
  FileJson,
  FilePlus2,
  FileText,
  Pencil,
  Radio,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useCollab } from '../collaboration/collab-provider';
import {
  useDocumentActions,
  useDocumentState,
} from '../documents/document-provider';
import { filterWorkspaceDocuments } from '../documents/workspace-store';

import { ThemeSelect, type Theme } from './theme-select';
import styles from './workspace-shell.module.css';

type SidebarProps = {
  collapsed: boolean;
  theme: Theme;
  onChangeTheme: (next: Theme) => void;
  onOpenCollab: () => void;
};

export function Sidebar({
  collapsed,
  theme,
  onChangeTheme,
  onOpenCollab,
}: SidebarProps) {
  const { activeDocumentId, documents, importError } = useDocumentState();
  const actions = useDocumentActions();
  const collab = useCollab();

  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const filteredDocuments = useMemo(
    () => filterWorkspaceDocuments(documents, query),
    [documents, query],
  );

  useEffect(() => {
    if (!renamingId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  function startRename(id: string, currentTitle: string) {
    setRenamingId(id);
    setRenameDraft(currentTitle);
  }

  function commitRename() {
    if (!renamingId) return;
    actions.renameDocument(renamingId, renameDraft);
    setRenamingId(null);
  }

  function cancelRename() {
    setRenamingId(null);
  }

  function handleCreateNew() {
    setQuery('');
    actions.createDocument();
    if (collab.isActive) {
      collab.leaveRoom();
    }
  }

  function handleSelectDocument(id: string) {
    actions.selectDocument(id);
    if (collab.isActive) {
      collab.leaveRoom();
    }
  }

  function handleDuplicate(id: string) {
    actions.duplicateDocument(id);
    if (collab.isActive) {
      collab.leaveRoom();
    }
  }

  function handleDelete(id: string) {
    if (renamingId === id) {
      setRenamingId(null);
    }
    actions.deleteDocument(id);
    if (collab.isActive) {
      collab.leaveRoom();
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      actions.importDocument(file.name, raw);
      if (collab.isActive) {
        collab.leaveRoom();
      }
    } catch {
      actions.setImportError(
        'Import failed: could not read the selected file.',
      );
    }
  }

  const activeExportTitle = collab.isActive ? collab.title : undefined;

  return (
    <aside
      id="workspace-sidebar"
      className={styles.sidebar}
      aria-label="Workspace sidebar"
      hidden={collapsed}
    >
      <div className={styles.workspaceIdentity}>
        <div className={styles.brand}>
          <Copy aria-hidden="true" className={styles.brandIcon} />
          <span>Slate</span>
        </div>
        <p className={styles.workspaceLabel}>
          {collab.isActive ? 'Live room session' : 'Personal workspace'}
        </p>
      </div>

      {collab.isActive && (
        <button
          type="button"
          className={styles.collabBanner}
          onClick={onOpenCollab}
        >
          <Radio aria-hidden="true" />
          <span className={styles.collabBannerText}>
            <strong>{collab.roomId}</strong>
            <span>
              {Math.max(1, collab.peers.length)}{' '}
              {Math.max(1, collab.peers.length) === 1 ? 'peer' : 'peers'} live
            </span>
          </span>
        </button>
      )}

      <div className={styles.sidebarActions}>
        <button
          type="button"
          className={styles.newDocButton}
          onClick={handleCreateNew}
        >
          <FilePlus2 aria-hidden="true" />
          <span>New document</span>
        </button>

        <div className={styles.searchField}>
          <Search aria-hidden="true" className={styles.searchIcon} />
          <input
            type="search"
            className={styles.searchInput}
            aria-label="Search documents"
            placeholder="Search documents…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className={styles.clearSearchButton}
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <section
        className={styles.documentsSection}
        aria-labelledby="documents-list-title"
      >
        <div className={styles.sectionHeading}>
          <h2 id="documents-list-title">Documents</h2>
          <span>{documents.length}</span>
        </div>

        {filteredDocuments.length === 0 ? (
          <p className={styles.emptyList}>
            {query ? 'No matching documents' : 'No local documents yet'}
          </p>
        ) : (
          <ul className={styles.documentList}>
            {filteredDocuments.map((doc) => {
              const isSelected =
                !collab.isActive && doc.id === activeDocumentId;
              const isRenaming = renamingId === doc.id;
              return (
                <li
                  key={doc.id}
                  className={styles.documentItem}
                  data-active={isSelected}
                >
                  {isRenaming ? (
                    <input
                      ref={renameInputRef}
                      type="text"
                      className={styles.renameInput}
                      aria-label={`Rename ${doc.title}`}
                      value={renameDraft}
                      maxLength={1000}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitRename();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          cancelRename();
                        }
                      }}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        className={styles.documentButton}
                        aria-current={isSelected ? 'page' : undefined}
                        onClick={() => handleSelectDocument(doc.id)}
                        title={doc.title}
                      >
                        <FileText aria-hidden="true" />
                        <span className={styles.documentMeta}>
                          <span className={styles.documentName}>
                            {doc.title}
                          </span>
                          {doc.preview && (
                            <span className={styles.documentPreview}>
                              {doc.preview}
                            </span>
                          )}
                        </span>
                      </button>
                      <div className={styles.documentRowActions}>
                        <button
                          type="button"
                          className={styles.rowIconButton}
                          aria-label={`Rename ${doc.title}`}
                          title="Rename"
                          onClick={() => startRename(doc.id, doc.title)}
                        >
                          <Pencil aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={styles.rowIconButton}
                          aria-label={`Duplicate ${doc.title}`}
                          title="Duplicate"
                          onClick={() => handleDuplicate(doc.id)}
                        >
                          <CopyPlus aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={styles.rowIconButton}
                          aria-label={`Delete ${doc.title}`}
                          title={
                            documents.length === 1
                              ? 'Reset to blank document'
                              : 'Delete'
                          }
                          onClick={() => handleDelete(doc.id)}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {importError && (
        <div className={styles.importAlert} role="alert">
          <span>{importError}</span>
          <button
            type="button"
            className={styles.rowIconButton}
            aria-label="Dismiss import error"
            onClick={() => actions.setImportError(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      <div className={styles.sidebarFooter}>
        <div className={styles.transferActions} aria-label="Import and export">
          <button
            type="button"
            className={styles.transferButton}
            title="Export active document as Markdown (.md)"
            onClick={() => actions.exportMarkdown(activeExportTitle)}
          >
            <Download aria-hidden="true" />
            <span>.md</span>
          </button>
          <button
            type="button"
            className={styles.transferButton}
            title="Export active document as JSON (.json)"
            onClick={() => actions.exportJson(activeExportTitle)}
          >
            <FileJson aria-hidden="true" />
            <span>.json</span>
          </button>
          <button
            type="button"
            className={styles.transferButton}
            title="Import a Markdown (.md) or JSON (.json) document"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload aria-hidden="true" />
            <span>Import</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.json,.txt"
            className={styles.hiddenFileInput}
            aria-label="Import document file"
            onChange={handleFileChange}
          />
        </div>
        <ThemeSelect theme={theme} onChangeTheme={onChangeTheme} />
      </div>
    </aside>
  );
}
