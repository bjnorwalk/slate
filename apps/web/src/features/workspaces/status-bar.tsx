'use client';

import { useDocumentState } from '../documents/document-provider';
import { SaveStatus } from '../documents/save-status';

import styles from './workspace-shell.module.css';

type StatusBarProps = {
  onOpenCommandPalette: () => void;
};

export function StatusBar({ onOpenCommandPalette }: StatusBarProps) {
  const { stats } = useDocumentState();

  const wordLabel = stats.words === 1 ? '1 word' : `${stats.words} words`;
  const charLabel =
    stats.characters === 1 ? '1 char' : `${stats.characters} chars`;

  return (
    <footer className={styles.statusBar} aria-label="Workspace status">
      <button
        type="button"
        className={styles.commandHint}
        aria-haspopup="dialog"
        title="Open command palette (Cmd/Ctrl+K)"
        onClick={onOpenCommandPalette}
      >
        <span>Commands</span>
        <kbd aria-hidden="true">⌘ K</kbd>
      </button>
      <div className={styles.statusRight}>
        <span
          className={styles.wordCount}
          aria-label={`${wordLabel}, ${charLabel}`}
        >
          {wordLabel} · {charLabel}
        </span>
        <span className={styles.statusDivider} aria-hidden="true" />
        <SaveStatus />
      </div>
    </footer>
  );
}
