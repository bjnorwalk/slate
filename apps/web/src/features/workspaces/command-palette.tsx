'use client';

import {
  Download,
  FileJson,
  FilePlus2,
  FileText,
  Moon,
  Search,
  Sun,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { useCollab } from '../collaboration/collab-provider';
import {
  useDocumentActions,
  useDocumentState,
} from '../documents/document-provider';
import { filterWorkspaceDocuments } from '../documents/workspace-store';

import type { Theme } from './theme-select';
import styles from './command-palette.module.css';

type CommandPaletteProps = {
  open: boolean;
  onClose: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenCollab: () => void;
};

type PaletteEntry = {
  id: string;
  group: 'Documents' | 'Actions';
  label: string;
  subtitle?: string | undefined;
  badge?: string | undefined;
  keywords: string;
  icon: LucideIcon;
  run: () => void;
};

export function CommandPalette({
  open,
  onClose,
  theme,
  onToggleTheme,
  onOpenCollab,
}: CommandPaletteProps) {
  const { activeDocumentId, documents } = useDocumentState();
  const docActions = useDocumentActions();
  const collab = useCollab();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const normalized = query.trim().toLowerCase();
    const matchedDocs = filterWorkspaceDocuments(documents, query);

    const docEntries: PaletteEntry[] = matchedDocs.map((doc) => ({
      id: `doc:${doc.id}`,
      group: 'Documents',
      label: doc.title,
      subtitle: doc.preview || undefined,
      badge:
        !collab.isActive && doc.id === activeDocumentId ? 'Current' : undefined,
      keywords: `${doc.title} ${doc.preview}`.toLowerCase(),
      icon: FileText,
      run: () => {
        docActions.selectDocument(doc.id);
        if (collab.isActive) {
          collab.leaveRoom();
        }
        onClose();
      },
    }));

    const nextThemeLabel =
      theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    const exportTitle = collab.isActive ? collab.title : undefined;

    const actionEntries: PaletteEntry[] = [
      {
        id: 'action:new-doc',
        group: 'Actions',
        label: 'New document',
        subtitle: 'Create a blank document in this workspace',
        keywords: 'new create document blank note file',
        icon: FilePlus2,
        run: () => {
          docActions.createDocument();
          if (collab.isActive) {
            collab.leaveRoom();
          }
          onClose();
        },
      },
      {
        id: 'action:collab',
        group: 'Actions',
        label: collab.isActive
          ? 'Manage live collaboration'
          : 'Start or join collaboration',
        subtitle: collab.isActive
          ? `Connected to ${collab.roomId}`
          : 'Sync edits in real time with Yjs',
        keywords: 'collaborate share live room sync yjs peers',
        icon: Users,
        run: () => {
          onClose();
          onOpenCollab();
        },
      },
      {
        id: 'action:export-md',
        group: 'Actions',
        label: 'Export as Markdown (.md)',
        subtitle: 'Download the active document as Markdown',
        keywords: 'export download markdown md file',
        icon: Download,
        run: () => {
          docActions.exportMarkdown(exportTitle);
          onClose();
        },
      },
      {
        id: 'action:export-json',
        group: 'Actions',
        label: 'Export as JSON (.json)',
        subtitle: 'Download structured Slate JSON',
        keywords: 'export download json backup file',
        icon: FileJson,
        run: () => {
          docActions.exportJson(exportTitle);
          onClose();
        },
      },
      {
        id: 'action:toggle-theme',
        group: 'Actions',
        label: nextThemeLabel,
        subtitle: `Current appearance: ${theme}`,
        keywords: 'theme appearance toggle dark light mode color',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    const filteredActions = normalized
      ? actionEntries.filter(
          (entry) =>
            entry.label.toLowerCase().includes(normalized) ||
            (entry.subtitle?.toLowerCase().includes(normalized) ?? false) ||
            entry.keywords.includes(normalized),
        )
      : actionEntries;

    return [...docEntries, ...filteredActions];
  }, [
    query,
    documents,
    activeDocumentId,
    collab,
    docActions,
    theme,
    onToggleTheme,
    onOpenCollab,
    onClose,
  ]);

  const safeIndex =
    entries.length > 0 ? Math.min(activeIndex, entries.length - 1) : 0;

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [open, safeIndex]);

  if (!open) return null;

  const docItems = entries.filter((entry) => entry.group === 'Documents');
  const actionItems = entries.filter((entry) => entry.group === 'Actions');
  const activeEntry = entries[safeIndex];

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (entries.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % entries.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + entries.length) % entries.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      entries[safeIndex]?.run();
    }
  }

  function renderOption(entry: PaletteEntry, index: number) {
    const Icon = entry.icon;
    const selected = index === safeIndex;
    return (
      <button
        key={entry.id}
        id={`${listId}-${index}`}
        type="button"
        role="option"
        aria-selected={selected}
        className={styles.option}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={entry.run}
      >
        <Icon aria-hidden="true" />
        <span className={styles.optionBody}>
          <span className={styles.optionTitle}>{entry.label}</span>
          {entry.subtitle && (
            <span className={styles.optionSubtitle}>{entry.subtitle}</span>
          )}
        </span>
        {entry.badge && (
          <span className={styles.optionBadge}>{entry.badge}</span>
        )}
      </button>
    );
  }

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className={styles.dialog}
        onKeyDown={handleKeyDown}
      >
        <div className={styles.searchBar}>
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className={styles.input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              activeEntry ? `${listId}-${safeIndex}` : undefined
            }
            aria-label="Search documents and commands"
            placeholder="Jump to document or run a command…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <kbd className={styles.escHint}>Esc</kbd>
        </div>

        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Workspace documents and commands"
          className={styles.results}
        >
          {entries.length === 0 ? (
            <div className={styles.empty}>
              No matching documents or commands
            </div>
          ) : (
            <>
              {docItems.length > 0 && (
                <div>
                  <div className={styles.groupLabel}>Documents</div>
                  {docItems.map((entry, idx) => renderOption(entry, idx))}
                </div>
              )}
              {actionItems.length > 0 && (
                <div>
                  <div className={styles.groupLabel}>Actions</div>
                  {actionItems.map((entry, idx) =>
                    renderOption(entry, docItems.length + idx),
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className={styles.footer}>
          <span>↑↓ to navigate · Enter to select</span>
          <span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
