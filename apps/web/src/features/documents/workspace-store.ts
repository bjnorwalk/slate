import type { JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';

import {
  DEFAULT_DOCUMENT_TITLE,
  EMPTY_DOCUMENT_CONTENT,
  isRecord,
  normalizeDocumentTitle,
  validateDocumentContent,
  type LocalDocument,
} from './local-document';

export const WORKSPACE_STORAGE_KEY = 'slate.workspace.v2';

export type WorkspaceDocument = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  content: JSONContent;
};

export type WorkspaceDocumentMeta = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  preview: string;
};

export type LocalWorkspace = {
  version: 2;
  activeDocumentId: string;
  documents: WorkspaceDocument[];
};

let fallbackIdCounter = 0;

export function generateDocumentId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  fallbackIdCounter += 1;
  return `doc-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}`;
}

function cloneContent(content: JSONContent): JSONContent {
  return JSON.parse(JSON.stringify(content)) as JSONContent;
}

export function extractDocumentPreview(content: JSONContent): string {
  const parts: string[] = [];

  function walk(node: JSONContent) {
    if (parts.join(' ').length > 160) return;
    if (typeof node.text === 'string' && node.text.trim()) {
      parts.push(node.text.trim());
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  }

  walk(content);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function createDocumentRecord(options?: {
  id?: string;
  title?: string;
  content?: JSONContent;
  now?: string;
}): WorkspaceDocument {
  const timestamp = options?.now ?? new Date().toISOString();
  return {
    id: options?.id ?? generateDocumentId(),
    title: normalizeDocumentTitle(options?.title ?? DEFAULT_DOCUMENT_TITLE),
    createdAt: timestamp,
    updatedAt: timestamp,
    content: cloneContent(options?.content ?? EMPTY_DOCUMENT_CONTENT),
  };
}

export function createInitialWorkspace(now?: string): LocalWorkspace {
  const initial = createDocumentRecord(now ? { now } : undefined);
  return {
    version: 2,
    activeDocumentId: initial.id,
    documents: [initial],
  };
}

export function migrateV1ToWorkspace(
  v1: LocalDocument,
  id?: string,
): LocalWorkspace {
  const migrated: WorkspaceDocument = {
    id: id ?? generateDocumentId(),
    title: normalizeDocumentTitle(v1.title),
    createdAt: v1.updatedAt,
    updatedAt: v1.updatedAt,
    content: cloneContent(v1.content),
  };
  return {
    version: 2,
    activeDocumentId: migrated.id,
    documents: [migrated],
  };
}

export function readLocalWorkspace(
  raw: string,
  schema: Schema,
): LocalWorkspace {
  const value: unknown = JSON.parse(raw);
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    typeof value.activeDocumentId !== 'string' ||
    !value.activeDocumentId.trim() ||
    !Array.isArray(value.documents) ||
    value.documents.length === 0
  ) {
    throw new Error('Unsupported local workspace record');
  }

  const seenIds = new Set<string>();
  const documents: WorkspaceDocument[] = [];

  for (const entry of value.documents) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      !entry.id.trim() ||
      entry.id.length > 200 ||
      seenIds.has(entry.id) ||
      typeof entry.title !== 'string' ||
      !entry.title.trim() ||
      entry.title.length > 1000 ||
      typeof entry.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(entry.createdAt)) ||
      typeof entry.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(entry.updatedAt))
    ) {
      throw new Error('Invalid document entry in local workspace');
    }

    seenIds.add(entry.id);
    documents.push({
      id: entry.id,
      title: entry.title,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      content: validateDocumentContent(entry.content, schema),
    });
  }

  if (!seenIds.has(value.activeDocumentId)) {
    throw new Error('Active document id is missing from workspace');
  }

  return {
    version: 2,
    activeDocumentId: value.activeDocumentId,
    documents,
  };
}

export function sortDocumentsByUpdatedAt<
  T extends { id: string; updatedAt: string; createdAt: string },
>(documents: readonly T[]): T[] {
  return [...documents].sort((a, b) => {
    const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (diff !== 0) return diff;
    const createdDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });
}

export function listWorkspaceDocumentMeta(
  workspace: LocalWorkspace,
): WorkspaceDocumentMeta[] {
  return sortDocumentsByUpdatedAt(workspace.documents).map((doc) => ({
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    preview: extractDocumentPreview(doc.content),
  }));
}

export function filterWorkspaceDocuments(
  documents: readonly WorkspaceDocumentMeta[],
  query: string,
): WorkspaceDocumentMeta[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...documents];
  return documents.filter(
    (doc) =>
      doc.title.toLowerCase().includes(normalized) ||
      doc.preview.toLowerCase().includes(normalized),
  );
}

export function getActiveDocument(
  workspace: LocalWorkspace,
): WorkspaceDocument {
  const found = workspace.documents.find(
    (doc) => doc.id === workspace.activeDocumentId,
  );
  if (found) return found;
  const first = workspace.documents[0];
  if (!first) {
    throw new Error('Workspace must contain at least one document');
  }
  return first;
}

export function addDocumentToWorkspace(
  workspace: LocalWorkspace,
  options?: { title?: string; content?: JSONContent; now?: string },
): { workspace: LocalWorkspace; created: WorkspaceDocument } {
  const created = createDocumentRecord(options);
  return {
    created,
    workspace: {
      version: 2,
      activeDocumentId: created.id,
      documents: [created, ...workspace.documents],
    },
  };
}

export function updateDocumentInWorkspace(
  workspace: LocalWorkspace,
  id: string,
  patch: { title?: string; content?: JSONContent; updatedAt?: string },
): LocalWorkspace {
  const updatedAt = patch.updatedAt ?? new Date().toISOString();
  let changed = false;
  const documents = workspace.documents.map((doc) => {
    if (doc.id !== id) return doc;
    changed = true;
    return {
      ...doc,
      title:
        patch.title !== undefined
          ? normalizeDocumentTitle(patch.title)
          : doc.title,
      content:
        patch.content !== undefined ? cloneContent(patch.content) : doc.content,
      updatedAt,
    };
  });

  if (!changed) return workspace;
  return { ...workspace, documents };
}

export function duplicateDocumentInWorkspace(
  workspace: LocalWorkspace,
  id: string,
  now?: string,
): { workspace: LocalWorkspace; duplicated: WorkspaceDocument } | null {
  const source = workspace.documents.find((doc) => doc.id === id);
  if (!source) return null;
  const copyTitle = `${source.title} (copy)`;
  const duplicated = createDocumentRecord({
    title: copyTitle,
    content: source.content,
    ...(now !== undefined ? { now } : {}),
  });
  return {
    duplicated,
    workspace: {
      version: 2,
      activeDocumentId: duplicated.id,
      documents: [duplicated, ...workspace.documents],
    },
  };
}

export function deleteDocumentFromWorkspace(
  workspace: LocalWorkspace,
  id: string,
  now?: string,
): LocalWorkspace {
  const remaining = workspace.documents.filter((doc) => doc.id !== id);
  if (remaining.length === workspace.documents.length) {
    return workspace;
  }

  // Always keep at least one open document in the workspace.
  if (remaining.length === 0) {
    return createInitialWorkspace(now);
  }

  const nextActiveId =
    workspace.activeDocumentId === id
      ? (sortDocumentsByUpdatedAt(remaining)[0]?.id ?? remaining[0]!.id)
      : workspace.activeDocumentId;

  return {
    version: 2,
    activeDocumentId: nextActiveId,
    documents: remaining,
  };
}
