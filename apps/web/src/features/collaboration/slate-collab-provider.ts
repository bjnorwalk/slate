import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as Y from 'yjs';

import {
  decodeProtocolMessage,
  encodeAwarenessMessage,
  encodeQueryAwareness,
  encodeSyncStep1,
  encodeSyncStep2,
  encodeSyncUpdate,
} from './yjs-protocol';

export const BROADCAST_CHANNEL_PREFIX = 'slate-collab:';

export const COLLAB_PALETTE = [
  '#315447',
  '#3b5b75',
  '#8c5340',
  '#6a4f78',
  '#86672e',
  '#2f6c66',
] as const;

export type CollabConnectionStatus =
  'connecting' | 'connected' | 'disconnected';

export type CollabTransportMode = 'broadcast' | 'websocket' | 'hybrid';

export type CollabUserProfile = {
  name: string;
  color: string;
};

export type CollabPeer = {
  clientId: number;
  name: string;
  color: string;
  isLocal: boolean;
};

export type BroadcastChannelLike = {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

export type WebSocketLike = {
  binaryType: string;
  readonly readyState: number;
  send: (data: Uint8Array) => void;
  close: (code?: number, reason?: string) => void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
};

export type SlateCollabProviderOptions = {
  roomId: string;
  doc?: Y.Doc;
  wsUrl?: string | null;
  user?: CollabUserProfile;
  broadcastChannelFactory?: (name: string) => BroadcastChannelLike | null;
  webSocketFactory?: (url: string) => WebSocketLike;
};

const REMOTE_ORIGIN = { source: 'slate-collab-remote' };
const WS_OPEN = 1;
const MIN_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 15_000;

export function pickPeerColor(seed?: string): string {
  if (!seed) {
    const index = Math.floor(Math.random() * COLLAB_PALETTE.length);
    return COLLAB_PALETTE[index] ?? COLLAB_PALETTE[0];
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COLLAB_PALETTE[hash % COLLAB_PALETTE.length] ?? COLLAB_PALETTE[0];
}

export function generateRoomId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `slate-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `slate-${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeRoomId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  // Allow users to paste a full shareable URL containing ?room=...
  if (candidate.includes('://') || candidate.includes('?')) {
    try {
      const url = new URL(
        candidate.startsWith('http')
          ? candidate
          : `https://slate.local/${candidate.replace(/^\/+/, '')}`,
      );
      const fromParam = url.searchParams.get('room');
      if (fromParam) candidate = fromParam.trim();
    } catch {
      // Fall through to raw room ID sanitization
    }
  }

  const cleaned = candidate.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 128);
  return cleaned.length > 0 ? cleaned : null;
}

export function validateWebSocketUrl(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function buildWebSocketRoomUrl(baseUrl: string, roomId: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  return `${normalized}/${encodeURIComponent(roomId)}`;
}

function toUint8Array(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

function isPeerUserRecord(
  value: unknown,
): value is { name?: unknown; color?: unknown } {
  return typeof value === 'object' && value !== null;
}

export class SlateCollabProvider {
  readonly roomId: string;
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  readonly meta: Y.Map<string>;
  readonly wsUrl: string | null;

  private readonly ownsDoc: boolean;
  private readonly webSocketFactory: (url: string) => WebSocketLike;
  private channel: BroadcastChannelLike | null = null;
  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempt = 0;
  private status: CollabConnectionStatus = 'connecting';
  private destroyed = false;

  private readonly statusListeners = new Set<
    (status: CollabConnectionStatus) => void
  >();
  private readonly peerListeners = new Set<(peers: CollabPeer[]) => void>();
  private readonly titleListeners = new Set<(title: string) => void>();

  constructor(options: SlateCollabProviderOptions) {
    const sanitizedRoom = sanitizeRoomId(options.roomId);
    if (!sanitizedRoom) {
      throw new Error('A valid collaboration room ID is required');
    }

    this.roomId = sanitizedRoom;
    this.ownsDoc = !options.doc;
    this.doc = options.doc ?? new Y.Doc();
    this.awareness = new Awareness(this.doc);
    this.meta = this.doc.getMap<string>('meta');
    this.wsUrl = validateWebSocketUrl(options.wsUrl);
    this.webSocketFactory =
      options.webSocketFactory ?? ((url) => new WebSocket(url));

    const initialUser = options.user ?? {
      name: 'Guest',
      color: pickPeerColor(String(this.doc.clientID)),
    };
    this.setUser(initialUser);

    this.doc.on('update', this.handleLocalDocUpdate);
    this.awareness.on('update', this.handleAwarenessUpdate);
    this.meta.observe(this.handleMetaChange);

    this.connectBroadcast(options.broadcastChannelFactory);
    if (this.wsUrl) {
      this.connectWebSocket();
    } else if (this.channel) {
      this.setStatus('connected');
    } else {
      this.setStatus('disconnected');
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageHide);
      window.addEventListener('beforeunload', this.handlePageHide);
    }
  }

  getStatus(): CollabConnectionStatus {
    return this.status;
  }

  getTransportMode(): CollabTransportMode {
    if (this.wsUrl && this.channel) return 'hybrid';
    if (this.wsUrl) return 'websocket';
    return 'broadcast';
  }

  getTitle(): string | undefined {
    const value = this.meta.get('title');
    return typeof value === 'string' ? value : undefined;
  }

  setTitle(title: string): void {
    if (this.destroyed) return;
    const sanitized = title.replace(/[\r\n]+/g, ' ').slice(0, 1000);
    if (this.meta.get('title') === sanitized) return;
    this.doc.transact(() => {
      this.meta.set('title', sanitized);
    }, 'local-meta');
  }

  setUser(profile: CollabUserProfile): void {
    if (this.destroyed) return;
    const name = profile.name.trim().slice(0, 64) || 'Guest';
    const color = profile.color || pickPeerColor(name);
    this.awareness.setLocalStateField('user', { name, color });
  }

  getPeers(): CollabPeer[] {
    const peers: CollabPeer[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      if (!state || typeof state !== 'object') return;
      const userField = (state as { user?: unknown }).user;
      if (!isPeerUserRecord(userField)) return;
      const name =
        typeof userField.name === 'string' && userField.name.trim()
          ? userField.name.trim()
          : 'Guest';
      const color =
        typeof userField.color === 'string' && userField.color.trim()
          ? userField.color.trim()
          : pickPeerColor(String(clientId));
      peers.push({
        clientId,
        name,
        color,
        isLocal: clientId === this.doc.clientID,
      });
    });

    // Keep local peer first, then deterministic sort by clientId.
    peers.sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      return a.clientId - b.clientId;
    });
    return peers;
  }

  subscribeStatus(
    listener: (status: CollabConnectionStatus) => void,
  ): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribePeers(listener: (peers: CollabPeer[]) => void): () => void {
    this.peerListeners.add(listener);
    return () => {
      this.peerListeners.delete(listener);
    };
  }

  subscribeTitle(listener: (title: string) => void): () => void {
    this.titleListeners.add(listener);
    return () => {
      this.titleListeners.delete(listener);
    };
  }

  destroy(): void {
    if (this.destroyed) return;

    clearTimeout(this.reconnectTimer);

    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHide);
      window.removeEventListener('beforeunload', this.handlePageHide);
    }

    // Notify peers immediately before tearing down transports.
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'local-leave');

    this.destroyed = true;

    this.doc.off('update', this.handleLocalDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    this.meta.unobserve(this.handleMetaChange);

    if (this.channel) {
      this.channel.onmessage = null;
      this.channel.close();
      this.channel = null;
    }

    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.close();
      this.socket = null;
    }

    this.awareness.destroy();
    if (this.ownsDoc) {
      this.doc.destroy();
    }

    this.setStatus('disconnected');
    this.statusListeners.clear();
    this.peerListeners.clear();
    this.titleListeners.clear();
  }

  private setStatus(next: CollabConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private emitPeers(): void {
    const peers = this.getPeers();
    for (const listener of this.peerListeners) {
      listener(peers);
    }
  }

  private readonly handlePageHide = (): void => {
    if (this.destroyed) return;
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'local-leave');
  };

  private readonly handleMetaChange = (): void => {
    const title = this.meta.get('title');
    if (typeof title !== 'string') return;
    for (const listener of this.titleListeners) {
      listener(title);
    }
  };

  private readonly handleLocalDocUpdate = (
    update: Uint8Array,
    origin: unknown,
  ): void => {
    if (this.destroyed || origin === REMOTE_ORIGIN) return;
    this.sendToAll(encodeSyncUpdate(update));
  };

  private readonly handleAwarenessUpdate = (
    {
      added,
      updated,
      removed,
    }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    this.emitPeers();
    if (this.destroyed || origin === REMOTE_ORIGIN) return;
    const changedClients = [...added, ...updated, ...removed];
    if (changedClients.length === 0) return;
    const encoded = encodeAwarenessUpdate(this.awareness, changedClients);
    this.sendToAll(encodeAwarenessMessage(encoded));
  };

  private sendBroadcast(frame: Uint8Array): void {
    if (!this.channel || this.destroyed) return;
    try {
      this.channel.postMessage(frame);
    } catch {
      // Ignore closed channel races
    }
  }

  private sendWebSocket(frame: Uint8Array): void {
    if (!this.socket || this.destroyed || this.socket.readyState !== WS_OPEN) {
      return;
    }
    try {
      this.socket.send(frame);
    } catch {
      // Ignore send errors; close handler will trigger reconnect
    }
  }

  private sendToAll(frame: Uint8Array): void {
    this.sendBroadcast(frame);
    this.sendWebSocket(frame);
  }

  private handleIncomingFrame(
    raw: unknown,
    reply: (frame: Uint8Array) => void,
  ): void {
    if (this.destroyed) return;
    const bytes = toUint8Array(raw);
    if (!bytes) return;

    let decoded;
    try {
      decoded = decodeProtocolMessage(bytes);
    } catch {
      return;
    }
    if (!decoded) return;

    switch (decoded.kind) {
      case 'syncStep1': {
        const diff = Y.encodeStateAsUpdate(this.doc, decoded.stateVector);
        reply(encodeSyncStep2(diff));
        break;
      }
      case 'syncStep2':
      case 'syncUpdate': {
        Y.applyUpdate(this.doc, decoded.update, REMOTE_ORIGIN);
        break;
      }
      case 'awareness': {
        applyAwarenessUpdate(this.awareness, decoded.update, REMOTE_ORIGIN);
        break;
      }
      case 'queryAwareness': {
        if (this.awareness.getLocalState() !== null) {
          const encoded = encodeAwarenessUpdate(this.awareness, [
            this.doc.clientID,
          ]);
          reply(encodeAwarenessMessage(encoded));
        }
        break;
      }
    }
  }

  private connectBroadcast(
    factory?: (name: string) => BroadcastChannelLike | null,
  ): void {
    const channelName = `${BROADCAST_CHANNEL_PREFIX}${this.roomId}`;
    let channel: BroadcastChannelLike | null = null;
    try {
      if (factory) {
        channel = factory(channelName);
      } else if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(channelName);
      }
    } catch {
      channel = null;
    }

    if (!channel) return;
    this.channel = channel;
    channel.onmessage = (event: MessageEvent) => {
      this.handleIncomingFrame(event.data, (reply) =>
        this.sendBroadcast(reply),
      );
    };

    // Broadcast initial state vector, local state diff, awareness, and query.
    this.sendBroadcast(encodeSyncStep1(Y.encodeStateVector(this.doc)));
    const localState = Y.encodeStateAsUpdate(this.doc);
    if (localState.byteLength > 2) {
      this.sendBroadcast(encodeSyncStep2(localState));
    }
    if (this.awareness.getLocalState() !== null) {
      this.sendBroadcast(
        encodeAwarenessMessage(
          encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        ),
      );
    }
    this.sendBroadcast(encodeQueryAwareness());
  }

  private connectWebSocket(): void {
    if (!this.wsUrl || this.destroyed) return;
    this.setStatus('connecting');

    let ws: WebSocketLike;
    try {
      ws = this.webSocketFactory(
        buildWebSocketRoomUrl(this.wsUrl, this.roomId),
      );
      ws.binaryType = 'arraybuffer';
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.destroyed || this.socket !== ws) return;
      this.reconnectAttempt = 0;
      this.setStatus('connected');
      this.sendWebSocket(encodeSyncStep1(Y.encodeStateVector(this.doc)));
      if (this.awareness.getLocalState() !== null) {
        this.sendWebSocket(
          encodeAwarenessMessage(
            encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
          ),
        );
      }
      this.sendWebSocket(encodeQueryAwareness());
    };

    ws.onmessage = (event: MessageEvent) => {
      if (this.destroyed || this.socket !== ws) return;
      this.handleIncomingFrame(event.data, (reply) =>
        this.sendWebSocket(reply),
      );
    };

    ws.onerror = () => {
      // Connection failure is followed by onclose which schedules reconnect.
    };

    ws.onclose = () => {
      if (this.destroyed || this.socket !== ws) return;
      this.socket = null;
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.destroyed || !this.wsUrl) return;
    clearTimeout(this.reconnectTimer);
    const delay = Math.min(
      MAX_RECONNECT_MS,
      MIN_RECONNECT_MS * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      if (!this.destroyed) {
        this.connectWebSocket();
      }
    }, delay);
  }
}
