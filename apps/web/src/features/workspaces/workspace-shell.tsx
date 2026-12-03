'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { CommandPalette } from './command-palette';
import { DocumentHeader } from './document-header';
import { Sidebar } from './sidebar';
import { StatusBar } from './status-bar';
import type { Theme } from './theme-select';
import styles from './workspace-shell.module.css';

type WorkspaceShellProps = {
  children: ReactNode;
};

export function WorkspaceShell({ children }: WorkspaceShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>('system');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);

  const handleChangeTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((current) => {
      let next: Theme;
      if (current === 'dark') {
        next = 'light';
      } else if (current === 'light') {
        next = 'dark';
      } else {
        const prefersDark =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-color-scheme: dark)').matches;
        next = prefersDark ? 'light' : 'dark';
      }
      document.documentElement.dataset.theme = next;
      return next;
    });
  }, []);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        setCollabOpen(false);
        setCommandPaletteOpen((open) => !open);
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  return (
    <div className={styles.shell} data-sidebar-collapsed={sidebarCollapsed}>
      <a className={styles.skipLink} href="#document">
        Skip to document
      </a>
      <Sidebar
        collapsed={sidebarCollapsed}
        theme={theme}
        onChangeTheme={handleChangeTheme}
        onOpenCollab={() => setCollabOpen(true)}
      />
      <DocumentHeader
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((collapsed) => !collapsed)}
        collabOpen={collabOpen}
        onCollabOpenChange={setCollabOpen}
      />
      <main
        id="document"
        className={styles.documentArea}
        aria-labelledby="document-title"
        tabIndex={-1}
      >
        {children}
      </main>
      <StatusBar
        onOpenCommandPalette={() => {
          setCollabOpen(false);
          setCommandPaletteOpen(true);
        }}
      />
      {commandPaletteOpen && (
        <CommandPalette
          open
          onClose={() => setCommandPaletteOpen(false)}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenCollab={() => setCollabOpen(true)}
        />
      )}
    </div>
  );
}
