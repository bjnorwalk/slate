'use client';

import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useMemo } from 'react';

import { useCollab } from '../collaboration/collab-provider';
import type { SlateCollabProvider } from '../collaboration/slate-collab-provider';
import { useDocumentActions } from '../documents/document-provider';
import { computeDocumentStats } from '../documents/document-serialization';
import { useWorkspaceAutosave } from '../documents/use-workspace-autosave';

import { createEditorOptions, editorOptions } from './editor-config';
import { FormattingToolbar } from './formatting-toolbar';
import { SelectionToolbar } from './selection-toolbar';
import { SlashMenu } from './slash-menu';
import styles from './editor.module.css';

function LocalDocumentEditor() {
  const actions = useDocumentActions();
  const editor = useEditor({
    ...editorOptions,
    editable: false,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
  });

  useEffect(() => {
    actions.registerEditor(editor);
    return () => actions.registerEditor(null);
  }, [editor, actions]);

  useWorkspaceAutosave(editor);

  return (
    <>
      {editor && <FormattingToolbar editor={editor} />}
      <EditorContent editor={editor} className={styles.editor} />
      {editor && <SelectionToolbar editor={editor} />}
      {editor && <SlashMenu editor={editor} />}
    </>
  );
}

function CollabDocumentEditor({ provider }: { provider: SlateCollabProvider }) {
  const actions = useDocumentActions();
  const collab = useCollab();

  const options = useMemo(
    () => createEditorOptions({ collaborationDoc: provider.doc }),
    [provider],
  );

  const editor = useEditor(
    {
      ...options,
      editable: true,
      immediatelyRender: false,
      shouldRerenderOnTransaction: false,
    },
    [options],
  );

  useEffect(() => {
    actions.registerEditor(editor);
    return () => actions.registerEditor(null);
  }, [editor, actions]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const emitStats = () => {
      if (editor.isDestroyed) return;
      actions.setStats(
        computeDocumentStats(
          editor.getText({ blockSeparator: ' ' }),
          editor.state.doc.textContent,
        ),
      );
    };

    emitStats();
    editor.on('update', emitStats);
    return () => {
      editor.off('update', emitStats);
    };
  }, [editor, actions]);

  // Seed a newly started room with the active local document if the room is empty.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const seed = collab.getPendingSeed(provider.roomId);
    if (!seed) return;

    const blocks = seed.content.content;
    const isEmptySeed =
      !blocks ||
      blocks.length === 0 ||
      (blocks.length === 1 &&
        blocks[0]?.type === 'paragraph' &&
        (!blocks[0].content || blocks[0].content.length === 0));

    if (!isEmptySeed && provider.doc.getXmlFragment('default').length === 0) {
      editor.commands.setContent(seed.content, { emitUpdate: false });
      actions.setStats(
        computeDocumentStats(
          editor.getText({ blockSeparator: ' ' }),
          editor.state.doc.textContent,
        ),
      );
    }

    const timer = setTimeout(() => {
      collab.clearPendingSeed(provider.roomId);
    }, 0);
    return () => clearTimeout(timer);
  }, [editor, provider, collab, actions]);

  return (
    <>
      {editor && <FormattingToolbar editor={editor} />}
      <EditorContent editor={editor} className={styles.editor} />
      {editor && <SelectionToolbar editor={editor} />}
      {editor && <SlashMenu editor={editor} />}
    </>
  );
}

export function DocumentEditor() {
  const collab = useCollab();

  if (collab.isActive) {
    if (!collab.provider) {
      return <div className={styles.editor} aria-busy="true" />;
    }
    return (
      <CollabDocumentEditor
        key={collab.provider.roomId}
        provider={collab.provider}
      />
    );
  }

  return <LocalDocumentEditor />;
}
