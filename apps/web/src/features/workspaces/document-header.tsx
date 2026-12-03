'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

import { CollabPopover } from '../collaboration/collab-popover';
import { useCollab } from '../collaboration/collab-provider';
import { DocumentTitle } from '../documents/document-provider';

import styles from './workspace-shell.module.css';

type DocumentHeaderProps = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  collabOpen: boolean;
  onCollabOpenChange: (open: boolean) => void;
};

export function DocumentHeader({
  sidebarCollapsed,
  onToggleSidebar,
  collabOpen,
  onCollabOpenChange,
}: DocumentHeaderProps) {
  const collab = useCollab();
  const SidebarIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <header className={styles.documentHeader}>
      <button
        type="button"
        className={styles.iconButton}
        aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
        aria-controls="workspace-sidebar"
        aria-expanded={!sidebarCollapsed}
        onClick={onToggleSidebar}
      >
        <SidebarIcon aria-hidden="true" />
      </button>
      <div className={styles.headerDivider} aria-hidden="true" />
      <div className={styles.breadcrumb} aria-label="Current document">
        <span className={styles.breadcrumbParent}>
          {collab.isActive ? `Room ${collab.roomId}` : 'Documents'}
        </span>
        <span className={styles.breadcrumbSeparator} aria-hidden="true">
          /
        </span>
        <span className={styles.breadcrumbTitle}>
          <DocumentTitle />
        </span>
      </div>
      <div className={styles.headerActions}>
        <CollabPopover open={collabOpen} onOpenChange={onCollabOpenChange} />
      </div>
    </header>
  );
}
