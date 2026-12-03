'use client';

import { ChevronDown, Sun } from 'lucide-react';
import { useState } from 'react';

import styles from './workspace-shell.module.css';

export type Theme = 'system' | 'light' | 'dark';

type ThemeSelectProps = {
  theme?: Theme;
  onChangeTheme?: (next: Theme) => void;
};

export function ThemeSelect({ theme, onChangeTheme }: ThemeSelectProps) {
  const [internalTheme, setInternalTheme] = useState<Theme>('system');
  const currentTheme = theme ?? internalTheme;

  function changeTheme(value: string) {
    if (value !== 'system' && value !== 'light' && value !== 'dark') return;
    if (onChangeTheme) {
      onChangeTheme(value);
    } else {
      document.documentElement.dataset.theme = value;
      setInternalTheme(value);
    }
  }

  return (
    <label className={styles.themeControl}>
      <Sun aria-hidden="true" />
      <span className={styles.themeLabel}>Appearance</span>
      <select
        aria-label="Appearance"
        value={currentTheme}
        onChange={(event) => changeTheme(event.target.value)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
      <ChevronDown aria-hidden="true" className={styles.selectChevron} />
    </label>
  );
}
