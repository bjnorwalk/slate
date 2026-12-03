'use client';

import type { Editor } from '@tiptap/core';
import { useEffect } from 'react';

import { useDocumentActions } from './document-provider';
import { startWorkspaceAutosave } from './workspace-autosave';

export function useWorkspaceAutosave(editor: Editor | null) {
  const actions = useDocumentActions();

  useEffect(() => {
    if (!editor) return;
    const autosave = startWorkspaceAutosave({
      editor,
      storage: () => window.localStorage,
      onState: actions.setSave,
      onWorkspace: actions.applyWorkspaceSnapshot,
      onStats: actions.setStats,
    });
    actions.registerWorkspace(autosave);
    return () => {
      autosave.stop();
      actions.registerWorkspace(null);
    };
  }, [editor, actions]);
}
