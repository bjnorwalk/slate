'use client';

import { Check, Copy, Link2, LogOut, Radio, Users } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { useDocumentActions } from '../documents/document-provider';

import { useCollab } from './collab-provider';
import { validateWebSocketUrl } from './slate-collab-provider';
import styles from './collab-popover.module.css';

type CollabPopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'G';
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export function CollabPopover({ open, onOpenChange }: CollabPopoverProps) {
  const collab = useCollab();
  const docActions = useDocumentActions();

  const [roomInput, setRoomInput] = useState('');
  const [wsInput, setWsInput] = useState(collab.defaultWsUrl ?? '');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const popoverId = useId();
  const displayNameId = useId();
  const joinInputId = useId();
  const wsInputId = useId();

  useEffect(() => {
    return () => clearTimeout(copyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      ) {
        onOpenChange(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange]);

  function resolveWsOption(): string | null | undefined {
    const trimmed = wsInput.trim();
    if (!trimmed) return null;
    const valid = validateWebSocketUrl(trimmed);
    if (!valid) {
      setError('WebSocket relay URL must start with ws:// or wss://');
      return undefined;
    }
    return valid;
  }

  function handleStartRoom() {
    setError(null);
    const wsOption = resolveWsOption();
    if (wsOption === undefined) return;
    const seed = docActions.getActiveSeed() ?? undefined;
    collab.startRoom(seed, wsOption);
    setRoomInput('');
  }

  function handleJoinSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const wsOption = resolveWsOption();
    if (wsOption === undefined) return;
    const ok = collab.joinRoom(roomInput, wsOption);
    if (!ok) {
      setError('Enter a valid room ID or paste a Slate room link.');
      return;
    }
    setRoomInput('');
  }

  async function handleCopyLink() {
    const shareUrl = collab.getShareUrl();
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(
        'Copy failed. You can copy the URL directly from the address bar.',
      );
    }
  }

  const visiblePeers = collab.peers.slice(0, 4);
  const overflowCount = Math.max(0, collab.peers.length - visiblePeers.length);

  const statusLabel =
    collab.status === 'connected'
      ? 'Connected'
      : collab.status === 'connecting'
        ? 'Connecting…'
        : 'Reconnecting…';

  const transportLabel =
    collab.transportMode === 'hybrid'
      ? 'Hybrid sync'
      : collab.transportMode === 'websocket'
        ? 'WebSocket'
        : 'Cross-tab';

  return (
    <div ref={rootRef} className={styles.root}>
      {collab.isActive && visiblePeers.length > 0 && (
        <div
          className={styles.peerStack}
          aria-label={`${collab.peers.length} connected ${collab.peers.length === 1 ? 'peer' : 'peers'}`}
        >
          {visiblePeers.map((peer) => (
            <span
              key={peer.clientId}
              className={styles.peerAvatar}
              style={{ backgroundColor: peer.color }}
              title={peer.isLocal ? `${peer.name} (You)` : peer.name}
            >
              {getInitials(peer.name)}
            </span>
          ))}
          {overflowCount > 0 && (
            <span
              className={`${styles.peerAvatar} ${styles.peerOverflow}`}
              title={`${overflowCount} more connected`}
            >
              +{overflowCount}
            </span>
          )}
        </div>
      )}

      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        data-active={collab.isActive}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        onClick={() => {
          setError(null);
          onOpenChange(!open);
        }}
      >
        {collab.isActive ? (
          <>
            <span
              className={styles.statusDot}
              data-status={collab.status}
              aria-hidden="true"
            />
            <span>Live</span>
          </>
        ) : (
          <>
            <Users aria-hidden="true" />
            <span>Collaborate</span>
          </>
        )}
      </button>

      {!collab.isActive && (
        <span
          className={styles.peerAvatar}
          style={{ backgroundColor: collab.user.color }}
          role="img"
          aria-label={`Signed in locally as ${collab.user.name.trim() || 'Guest'}`}
          title={collab.user.name.trim() || 'Guest'}
        >
          {getInitials(collab.user.name)}
        </span>
      )}

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Real-time collaboration"
          className={styles.popover}
        >
          <div className={styles.popoverHeader}>
            <h2 className={styles.popoverTitle}>Real-time collaboration</h2>
            {collab.isActive && (
              <span className={styles.transportBadge}>{transportLabel}</span>
            )}
          </div>

          {collab.isActive ? (
            <>
              <div className={styles.roomCard}>
                <div className={styles.roomMeta}>
                  <span className={styles.roomStatus}>
                    <span
                      className={styles.statusDot}
                      data-status={collab.status}
                      aria-hidden="true"
                    />
                    {statusLabel}
                  </span>
                  <span className={styles.roomCode} title={collab.roomId ?? ''}>
                    {collab.roomId}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${styles.secondaryButton} ${styles.fullWidthButton}`}
                  onClick={handleCopyLink}
                >
                  {copied ? (
                    <>
                      <Check aria-hidden="true" />
                      <span>Copied room link</span>
                    </>
                  ) : (
                    <>
                      <Copy aria-hidden="true" />
                      <span>Copy shareable link</span>
                    </>
                  )}
                </button>
              </div>

              <div className={styles.field}>
                <label htmlFor={displayNameId}>Your display name</label>
                <input
                  id={displayNameId}
                  type="text"
                  className={styles.input}
                  value={collab.user.name}
                  placeholder="Guest"
                  maxLength={64}
                  onChange={(event) => collab.setUserName(event.target.value)}
                />
              </div>

              <div className={styles.peersSection}>
                <p className={styles.sectionLabel}>
                  Connected peers ({Math.max(1, collab.peers.length)})
                </p>
                <ul className={styles.peerList}>
                  {collab.peers.map((peer) => (
                    <li key={peer.clientId} className={styles.peerRow}>
                      <span
                        className={styles.peerDot}
                        style={{ backgroundColor: peer.color }}
                        aria-hidden="true"
                      />
                      <span className={styles.peerName}>{peer.name}</span>
                      {peer.isLocal && (
                        <span className={styles.peerTag}>You</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}

              <button
                type="button"
                className={styles.dangerButton}
                onClick={() => {
                  collab.leaveRoom();
                  onOpenChange(false);
                }}
              >
                <LogOut aria-hidden="true" />
                <span>Leave room</span>
              </button>
            </>
          ) : (
            <>
              <p className={styles.description}>
                Sync edits and document title live via Yjs CRDT across tabs on
                this browser, or across devices when a WebSocket relay is set.
              </p>

              <div className={styles.field}>
                <label htmlFor={displayNameId}>Your display name</label>
                <input
                  id={displayNameId}
                  type="text"
                  className={styles.input}
                  value={collab.user.name}
                  placeholder="Guest"
                  maxLength={64}
                  onChange={(event) => collab.setUserName(event.target.value)}
                />
              </div>

              <button
                type="button"
                className={styles.primaryButton}
                onClick={handleStartRoom}
              >
                <Radio aria-hidden="true" />
                <span>Start collaboration room</span>
              </button>

              <div className={styles.divider}>or join existing</div>

              <form className={styles.inlineForm} onSubmit={handleJoinSubmit}>
                <input
                  id={joinInputId}
                  type="text"
                  className={styles.input}
                  aria-label="Room ID or link"
                  placeholder="Room ID or ?room= link"
                  value={roomInput}
                  onChange={(event) => {
                    setRoomInput(event.target.value);
                    if (error) setError(null);
                  }}
                />
                <button type="submit" className={styles.secondaryButton}>
                  <Link2 aria-hidden="true" />
                  <span>Join</span>
                </button>
              </form>

              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}

              <details className={styles.advanced}>
                <summary>Optional WebSocket relay</summary>
                <div className={styles.advancedBody}>
                  <div className={styles.field}>
                    <label htmlFor={wsInputId}>
                      Relay URL (ws:// or wss://)
                    </label>
                    <input
                      id={wsInputId}
                      type="url"
                      className={styles.input}
                      placeholder="wss://your-yjs-relay.example"
                      value={wsInput}
                      onChange={(event) => {
                        setWsInput(event.target.value);
                        if (error) setError(null);
                      }}
                    />
                  </div>
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}
