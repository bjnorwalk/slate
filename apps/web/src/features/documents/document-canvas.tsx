'use client';

import { useEffect, useRef } from 'react';

import { useCollab } from '../collaboration/collab-provider';
import { DocumentEditor } from '../editor/editor';

import { useDocumentActions, useDocumentState } from './document-provider';
import {
  DEFAULT_DOCUMENT_TITLE,
  normalizeDocumentTitle,
} from './local-document';
import { SaveRecovery } from './save-status';
import styles from './document-canvas.module.css';

function EditableDocumentTitle() {
  const { title } = useDocumentState();
  const actions = useDocumentActions();
  const collab = useCollab();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const value = collab.isActive ? collab.title : title;
  const displayTitle = normalizeDocumentTitle(value);

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    const handleResize = () => {
      const element = inputRef.current;
      if (!element) return;
      element.style.height = '0px';
      element.style.height = `${element.scrollHeight}px`;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  function handleChange(nextRaw: string) {
    const cleaned = nextRaw.replace(/[\r\n]+/g, ' ');
    if (collab.isActive) {
      collab.setTitle(cleaned);
    } else {
      actions.updateTitle(cleaned);
    }
  }

  function handleBlur() {
    if (!value.trim()) {
      if (collab.isActive) {
        collab.setTitle(DEFAULT_DOCUMENT_TITLE);
      } else {
        actions.updateTitle(DEFAULT_DOCUMENT_TITLE);
      }
    }
  }

  return (
    <h1 className={styles.titleHeading}>
      <span id="document-title" className={styles.srOnly}>
        {displayTitle}
      </span>
      <textarea
        ref={inputRef}
        rows={1}
        className={styles.titleInput}
        aria-label="Document title"
        placeholder={DEFAULT_DOCUMENT_TITLE}
        value={value}
        maxLength={1000}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleBlur}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            actions.focusEditor();
          } else if (event.key === 'Escape') {
            event.currentTarget.blur();
          }
        }}
      />
    </h1>
  );
}

export function DocumentCanvas() {
  return (
    <article className={styles.canvas}>
      <EditableDocumentTitle />
      <SaveRecovery />
      <div className={styles.content}>
        <DocumentEditor />
      </div>
    </article>
  );
}
