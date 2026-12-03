import { CollabProvider } from '@/features/collaboration/collab-provider';
import { DocumentCanvas } from '@/features/documents/document-canvas';
import { DocumentProvider } from '@/features/documents/document-provider';
import { WorkspaceShell } from '@/features/workspaces/workspace-shell';

export default function HomePage() {
  return (
    <DocumentProvider>
      <CollabProvider>
        <WorkspaceShell>
          <DocumentCanvas />
        </WorkspaceShell>
      </CollabProvider>
    </DocumentProvider>
  );
}
