'use client';

import type { JSONContent } from '@tiptap/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  DEFAULT_DOCUMENT_TITLE,
  normalizeDocumentTitle,
} from '../documents/local-document';

import {
  SlateCollabProvider,
  generateRoomId,
  pickPeerColor,
  sanitizeRoomId,
  validateWebSocketUrl,
  type CollabConnectionStatus,
  type CollabPeer,
  type CollabTransportMode,
  type CollabUserProfile,
} from './slate-collab-provider';

const PROFILE_STORAGE_KEY = 'slate.collab.profile.v1';

export type CollabSeed = {
  title: string;
  content: JSONContent;
};

type CollabSession = {
  roomId: string;
  wsUrl: string | null;
};

type ActiveCollabState = {
  provider: SlateCollabProvider | null;
  status: CollabConnectionStatus;
  transportMode: CollabTransportMode;
  peers: CollabPeer[];
  title: string | undefined;
};

export type CollabContextValue = {
  isActive: boolean;
  roomId: string | null;
  wsUrl: string | null;
  defaultWsUrl: string | null;
  provider: SlateCollabProvider | null;
  status: CollabConnectionStatus;
  transportMode: CollabTransportMode;
  peers: CollabPeer[];
  title: string;
  user: CollabUserProfile;
  startRoom: (seed?: CollabSeed, customWsUrl?: string | null) => string;
  joinRoom: (rawInput: string, customWsUrl?: string | null) => boolean;
  leaveRoom: () => void;
  setTitle: (nextTitle: string) => void;
  setUserName: (nextName: string) => void;
  getShareUrl: () => string;
  getPendingSeed: (roomId: string) => CollabSeed | null;
  clearPendingSeed: (roomId: string) => void;
};

const DEFAULT_USER: CollabUserProfile = {
  name: 'Guest',
  color: pickPeerColor('slate-local-guest'),
};

const INACTIVE_CONTEXT: CollabContextValue = {
  isActive: false,
  roomId: null,
  wsUrl: null,
  defaultWsUrl: null,
  provider: null,
  status: 'disconnected',
  transportMode: 'broadcast',
  peers: [],
  title: DEFAULT_DOCUMENT_TITLE,
  user: DEFAULT_USER,
  startRoom: () => '',
  joinRoom: () => false,
  leaveRoom: () => {},
  setTitle: () => {},
  setUserName: () => {},
  getShareUrl: () => '',
  getPendingSeed: () => null,
  clearPendingSeed: () => {},
};

const CollabContext = createContext<CollabContextValue>(INACTIVE_CONTEXT);

function getEnvWsUrl(): string | null {
  return validateWebSocketUrl(process.env.NEXT_PUBLIC_SLATE_WS_URL);
}

function readStoredProfile(): CollabUserProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as { name?: unknown; color?: unknown };
    const name =
      typeof record.name === 'string' && record.name.trim()
        ? record.name.trim().slice(0, 64)
        : 'Guest';
    const color =
      typeof record.color === 'string' && record.color.trim()
        ? record.color.trim()
        : pickPeerColor(name);
    return { name, color };
  } catch {
    return null;
  }
}

function writeStoredProfile(profile: CollabUserProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

function readSessionFromLocation(): CollabSession | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const roomId = sanitizeRoomId(params.get('room'));
  if (!roomId) return null;
  const wsFromUrl = validateWebSocketUrl(params.get('ws'));
  return {
    roomId,
    wsUrl: wsFromUrl ?? getEnvWsUrl(),
  };
}

function extractWsUrlFromInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.includes('?')) return null;
  try {
    const parsed = new URL(
      trimmed.startsWith('http')
        ? trimmed
        : `https://slate.local/${trimmed.replace(/^\/+/, '')}`,
    );
    return validateWebSocketUrl(parsed.searchParams.get('ws'));
  } catch {
    return null;
  }
}

function updateBrowserUrl(
  roomId: string | null,
  wsUrl: string | null,
  envWsUrl: string | null,
): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (roomId) {
    url.searchParams.set('room', roomId);
    if (wsUrl && wsUrl !== envWsUrl) {
      url.searchParams.set('ws', wsUrl);
    } else if (!wsUrl) {
      url.searchParams.delete('ws');
    }
  } else {
    url.searchParams.delete('room');
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(null, '', next);
}

const EMPTY_ACTIVE_STATE: ActiveCollabState = {
  provider: null,
  status: 'disconnected',
  transportMode: 'broadcast',
  peers: [],
  title: undefined,
};

export function CollabProvider({ children }: { children: ReactNode }) {
  const defaultWsUrl = useMemo(() => getEnvWsUrl(), []);
  const [session, setSession] = useState<CollabSession | null>(null);
  const [user, setUser] = useState<CollabUserProfile>(DEFAULT_USER);
  const [active, setActive] = useState<ActiveCollabState>(EMPTY_ACTIVE_STATE);

  const userRef = useRef<CollabUserProfile>(user);
  const pendingSeedRef = useRef<(CollabSeed & { roomId: string }) | null>(null);
  const providerRef = useRef<SlateCollabProvider | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Hydrate initial profile and ?room= URL parameter on client mount.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const stored = readStoredProfile();
      if (stored) {
        userRef.current = stored;
        setUser(stored);
      }
      setSession(readSessionFromLocation());
    });

    const handlePopState = () => {
      setSession(readSessionFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Connect and tear down SlateCollabProvider when session changes.
  useEffect(() => {
    if (!session) {
      providerRef.current = null;
      return;
    }

    let cancelled = false;
    const instance = new SlateCollabProvider({
      roomId: session.roomId,
      wsUrl: session.wsUrl,
      user: userRef.current,
    });
    providerRef.current = instance;

    if (pendingSeedRef.current?.roomId === session.roomId) {
      instance.setTitle(pendingSeedRef.current.title);
    }

    const syncSnapshot = () => {
      if (cancelled) return;
      setActive({
        provider: instance,
        status: instance.getStatus(),
        transportMode: instance.getTransportMode(),
        peers: instance.getPeers(),
        title: instance.getTitle(),
      });
    };

    queueMicrotask(syncSnapshot);

    const offStatus = instance.subscribeStatus((status) => {
      if (cancelled) return;
      setActive((prev) =>
        prev.provider === instance ? { ...prev, status } : prev,
      );
    });
    const offPeers = instance.subscribePeers((peers) => {
      if (cancelled) return;
      setActive((prev) =>
        prev.provider === instance ? { ...prev, peers } : prev,
      );
    });
    const offTitle = instance.subscribeTitle((title) => {
      if (cancelled) return;
      setActive((prev) =>
        prev.provider === instance ? { ...prev, title } : prev,
      );
    });

    return () => {
      cancelled = true;
      offStatus();
      offPeers();
      offTitle();
      instance.destroy();
      if (providerRef.current === instance) {
        providerRef.current = null;
      }
      setActive(EMPTY_ACTIVE_STATE);
    };
  }, [session]);

  const startRoom = useCallback(
    (seed?: CollabSeed, customWsUrl?: string | null) => {
      const roomId = generateRoomId();
      const wsUrl =
        customWsUrl !== undefined
          ? validateWebSocketUrl(customWsUrl)
          : defaultWsUrl;
      if (seed) {
        pendingSeedRef.current = {
          roomId,
          title: normalizeDocumentTitle(seed.title),
          content: seed.content,
        };
      } else {
        pendingSeedRef.current = null;
      }
      updateBrowserUrl(roomId, wsUrl, defaultWsUrl);
      setSession({ roomId, wsUrl });
      return roomId;
    },
    [defaultWsUrl],
  );

  const joinRoom = useCallback(
    (rawInput: string, customWsUrl?: string | null) => {
      const roomId = sanitizeRoomId(rawInput);
      if (!roomId) return false;
      const wsFromInput = extractWsUrlFromInput(rawInput);
      const wsUrl =
        customWsUrl !== undefined
          ? validateWebSocketUrl(customWsUrl)
          : (wsFromInput ?? defaultWsUrl);
      pendingSeedRef.current = null;
      updateBrowserUrl(roomId, wsUrl, defaultWsUrl);
      setSession({ roomId, wsUrl });
      return true;
    },
    [defaultWsUrl],
  );

  const leaveRoom = useCallback(() => {
    pendingSeedRef.current = null;
    updateBrowserUrl(null, null, defaultWsUrl);
    setSession(null);
  }, [defaultWsUrl]);

  const setTitle = useCallback((nextTitle: string) => {
    const provider = providerRef.current;
    if (!provider) return;
    provider.setTitle(nextTitle);
  }, []);

  const setUserName = useCallback((nextName: string) => {
    const cleaned = nextName.replace(/[\r\n]+/g, ' ').slice(0, 64);
    const display = cleaned.trim() || 'Guest';
    const nextProfile: CollabUserProfile = {
      name: cleaned,
      color: pickPeerColor(display),
    };
    userRef.current = { name: display, color: nextProfile.color };
    setUser(nextProfile);
    writeStoredProfile({ name: display, color: nextProfile.color });
    providerRef.current?.setUser({ name: display, color: nextProfile.color });
  }, []);

  const getShareUrl = useCallback(() => {
    if (typeof window === 'undefined' || !session) return '';
    const url = new URL(window.location.href);
    url.searchParams.set('room', session.roomId);
    if (session.wsUrl && session.wsUrl !== defaultWsUrl) {
      url.searchParams.set('ws', session.wsUrl);
    }
    return url.toString();
  }, [session, defaultWsUrl]);

  const getPendingSeed = useCallback((roomId: string) => {
    const seed = pendingSeedRef.current;
    if (!seed || seed.roomId !== roomId) return null;
    return { title: seed.title, content: seed.content };
  }, []);

  const clearPendingSeed = useCallback((roomId: string) => {
    if (pendingSeedRef.current?.roomId === roomId) {
      pendingSeedRef.current = null;
    }
  }, []);

  const value = useMemo<CollabContextValue>(
    () => ({
      isActive: session !== null,
      roomId: session?.roomId ?? null,
      wsUrl: session?.wsUrl ?? null,
      defaultWsUrl,
      provider: active.provider,
      status: active.status,
      transportMode: active.transportMode,
      peers: active.peers,
      title: active.title ?? DEFAULT_DOCUMENT_TITLE,
      user,
      startRoom,
      joinRoom,
      leaveRoom,
      setTitle,
      setUserName,
      getShareUrl,
      getPendingSeed,
      clearPendingSeed,
    }),
    [
      session,
      defaultWsUrl,
      active,
      user,
      startRoom,
      joinRoom,
      leaveRoom,
      setTitle,
      setUserName,
      getShareUrl,
      getPendingSeed,
      clearPendingSeed,
    ],
  );

  return <CollabContext value={value}>{children}</CollabContext>;
}

export function useCollab(): CollabContextValue {
  return useContext(CollabContext);
}
