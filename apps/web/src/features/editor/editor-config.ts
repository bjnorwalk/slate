import type { EditorOptions } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import type * as Y from 'yjs';

const baseStarterKitOptions = {
  heading: { levels: [1, 2, 3] as (1 | 2 | 3)[] },
  link: { openOnClick: false, autolink: false, linkOnPaste: false },
  underline: false as const,
  dropcursor: { color: 'var(--accent)' },
};

const baseEditorProps: EditorOptions['editorProps'] = {
  attributes: {
    role: 'textbox',
    'aria-label': 'Document content',
    'aria-multiline': 'true',
    spellcheck: 'true',
  },
};

export const editorOptions: Partial<EditorOptions> = {
  extensions: [
    StarterKit.configure(baseStarterKitOptions),
    Placeholder.configure({ placeholder: 'Start writing…' }),
  ],
  content: { type: 'doc', content: [{ type: 'paragraph' }] },
  injectCSS: false,
  editorProps: baseEditorProps,
};

export function createEditorOptions(options?: {
  collaborationDoc?: Y.Doc | null;
}): Partial<EditorOptions> {
  if (!options?.collaborationDoc) {
    return editorOptions;
  }

  return {
    extensions: [
      StarterKit.configure({
        ...baseStarterKitOptions,
        undoRedo: false,
      }),
      Placeholder.configure({ placeholder: 'Start writing…' }),
      Collaboration.configure({
        document: options.collaborationDoc,
      }),
    ],
    injectCSS: false,
    editorProps: baseEditorProps,
  };
}
