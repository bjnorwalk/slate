'use client';

import type { Editor } from '@tiptap/core';
import {
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  SquareCode,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  detectSlashCommand,
  executeSlashCommand,
  filterSlashCommands,
  type SlashCommandId,
  type SlashCommandMatch,
} from './slash-commands';
import styles from './slash-menu.module.css';

const COMMAND_ICONS: Record<SlashCommandId, LucideIcon> = {
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  paragraph: Pilcrow,
  bulletList: List,
  orderedList: ListOrdered,
  blockquote: Quote,
  codeBlock: SquareCode,
  horizontalRule: Minus,
};

const MENU_WIDTH_PX = 280;
const MENU_MAX_HEIGHT_PX = 304;
const VIEWPORT_PADDING_PX = 12;

function computeMenuPosition(
  editor: Editor,
  from: number,
): { top: number; left: number } {
  const fallback = { top: 120, left: 48 };
  try {
    const coords = editor.view.coordsAtPos(from);
    const viewportWidth = window.innerWidth || 1024;
    const viewportHeight = window.innerHeight || 768;

    const maxLeft = Math.max(
      VIEWPORT_PADDING_PX,
      viewportWidth - MENU_WIDTH_PX - VIEWPORT_PADDING_PX,
    );
    const left = Math.min(Math.max(VIEWPORT_PADDING_PX, coords.left), maxLeft);

    const spaceBelow = viewportHeight - coords.bottom - VIEWPORT_PADDING_PX;
    const top =
      spaceBelow >= 180 || coords.top < MENU_MAX_HEIGHT_PX
        ? Math.min(coords.bottom + 6, viewportHeight - VIEWPORT_PADDING_PX - 60)
        : Math.max(VIEWPORT_PADDING_PX, coords.top - MENU_MAX_HEIGHT_PX - 6);

    return { top, left };
  } catch {
    return fallback;
  }
}

export function SlashMenu({ editor }: { editor: Editor }) {
  const [match, setMatch] = useState<SlashCommandMatch | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<{ top: number; left: number }>({
    top: 120,
    left: 48,
  });

  const menuRef = useRef<HTMLDivElement>(null);
  const dismissedRef = useRef<{ from: number; query: string } | null>(null);
  const listId = useId();

  const items = useMemo(
    () => (match ? filterSlashCommands(match.query) : []),
    [match],
  );

  // Auto-hide if the user kept typing a multi-word phrase with no matching commands.
  const isOpen =
    match !== null && !(items.length === 0 && match.query.includes(' '));

  const safeIndex =
    items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;

  const stateRef = useRef({
    isOpen,
    match,
    items,
    safeIndex,
  });

  useEffect(() => {
    stateRef.current = { isOpen, match, items, safeIndex };
  }, [isOpen, match, items, safeIndex]);

  const syncMatch = useCallback(() => {
    if (editor.isDestroyed) {
      setMatch(null);
      return;
    }
    const detected = detectSlashCommand(editor.state, editor.isEditable);
    if (!detected) {
      dismissedRef.current = null;
      setMatch(null);
      return;
    }
    const dismissed = dismissedRef.current;
    if (
      dismissed &&
      dismissed.from === detected.range.from &&
      detected.query.startsWith(dismissed.query)
    ) {
      setMatch(null);
      return;
    }
    dismissedRef.current = null;
    setMatch((prev) => {
      if (prev && prev.query !== detected.query) {
        setActiveIndex(0);
      } else if (!prev) {
        setActiveIndex(0);
      }
      return detected;
    });
    setPosition(computeMenuPosition(editor, detected.range.from));
  }, [editor]);

  useEffect(() => {
    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const next = event.relatedTarget;
      if (next instanceof Node && menuRef.current?.contains(next)) {
        return;
      }
      setMatch(null);
    };

    editor.on('transaction', syncMatch);
    editor.on('blur', handleBlur);
    return () => {
      editor.off('transaction', syncMatch);
      editor.off('blur', handleBlur);
    };
  }, [editor, syncMatch]);

  // Reposition on document scroll or viewport resize while open.
  useEffect(() => {
    if (!isOpen || !match) return;
    const from = match.range.from;
    const updatePosition = () => {
      setPosition(computeMenuPosition(editor, from));
    };
    const scroller = document.getElementById('document');
    scroller?.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);
    return () => {
      scroller?.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [editor, isOpen, match]);

  // Intercept navigation keys in capture phase before ProseMirror handles them.
  useEffect(() => {
    const dom = editor.view.dom;

    function handleKeyDown(event: KeyboardEvent) {
      const current = stateRef.current;
      if (!current.isOpen || !current.match) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismissedRef.current = {
          from: current.match.range.from,
          query: current.match.query,
        };
        setMatch(null);
        return;
      }

      if (current.items.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex((prev) => (prev + 1) % current.items.length);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex(
          (prev) => (prev - 1 + current.items.length) % current.items.length,
        );
        return;
      }

      if (event.key === 'Enter' && !event.shiftKey) {
        const chosen = current.items[current.safeIndex];
        if (!chosen) return;
        event.preventDefault();
        event.stopPropagation();
        executeSlashCommand(editor, chosen.id, current.match.range);
        setMatch(null);
      }
    }

    dom.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      dom.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [editor]);

  // Scroll the active option into view within the menu list.
  useEffect(() => {
    if (!isOpen) return;
    const activeEl = menuRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, safeIndex]);

  if (!isOpen || !match) return null;

  return (
    <div
      ref={menuRef}
      id={listId}
      role="listbox"
      aria-label="Insert block"
      className={styles.menu}
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
    >
      <div className={styles.header}>
        <span>Blocks</span>
        <span>↑↓ · Enter</span>
      </div>
      {items.length === 0 ? (
        <div className={styles.empty}>No matching blocks</div>
      ) : (
        <div className={styles.list}>
          {items.map((item, index) => {
            const Icon = COMMAND_ICONS[item.id];
            const selected = index === safeIndex;
            return (
              <button
                key={item.id}
                id={`${listId}-${item.id}`}
                type="button"
                role="option"
                aria-selected={selected}
                className={styles.item}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => {
                  // Keep editor selection and focus intact while clicking.
                  event.preventDefault();
                }}
                onClick={() => {
                  executeSlashCommand(editor, item.id, match.range);
                  setMatch(null);
                }}
              >
                <span className={styles.itemIcon} aria-hidden="true">
                  <Icon />
                </span>
                <span className={styles.itemBody}>
                  <span className={styles.itemLabel}>{item.label}</span>
                  <span className={styles.itemDescription}>
                    {item.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
