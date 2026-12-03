import { Editor } from '@tiptap/core';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { DocumentProvider } from '../documents/document-provider';
import { createEditorOptions } from '../editor/editor-config';

import { CollabPopover } from './collab-popover';
import { CollabProvider } from './collab-provider';
import {
  SlateCollabProvider,
  sanitizeRoomId,
  validateWebSocketUrl,
  type BroadcastChannelLike,
  type CollabConnectionStatus,
  type WebSocketLike,
} from './slate-collab-provider';
import {
  decodeProtocolMessage,
  encodeAwarenessMessage,
  encodeQueryAwareness,
  encodeSyncStep1,
  encodeSyncStep2,
  encodeSyncUpdate,
} from './yjs-protocol';

/**
 * Deterministic in-memory BroadcastChannel hub that faithfully mimics browser
 * BroadcastChannel semantics (delivers frames to all OTHER peers on the same
 * channel name, never back to the sender).
 */
class MockBroadcastBus {
  private readonly channels = new Map<string, Set<MockChannel>>();

  createFactory(): (name: string) => BroadcastChannelLike {
    return (name: string) => {
      const channel = new MockChannel(this, name);
      let group = this.channels.get(name);
      if (!group) {
        group = new Set();
        this.channels.set(name, group);
      }
      group.add(channel);
      return channel;
    };
  }

  dispatch(sender: MockChannel, name: string, message: unknown): void {
    const group = this.channels.get(name);
    if (!group) return;
    const payload =
      message instanceof Uint8Array ? new Uint8Array(message) : message;
    for (const peer of [...group]) {
      if (peer === sender || peer.closed) continue;
      peer.onmessage?.({ data: payload } as MessageEvent);
    }
  }

  remove(channel: MockChannel, name: string): void {
    this.channels.get(name)?.delete(channel);
  }
}

class MockChannel implements BroadcastChannelLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;

  constructor(
    private readonly bus: MockBroadcastBus,
    private readonly name: string,
  ) {}

  postMessage(message: unknown): void {
    if (this.closed) return;
    this.bus.dispatch(this, this.name, message);
  }

  close(): void {
    this.closed = true;
    this.bus.remove(this, this.name);
  }
}

/**
 * Simple in-memory WebSocket relay matching y-websocket frame forwarding
 * between sockets connected to the same room URL.
 */
class MockWebSocketRelay {
  private readonly rooms = new Map<string, Set<MockWebSocket>>();

  createFactory(): (url: string) => WebSocketLike {
    return (url: string) => {
      const socket = new MockWebSocket(this, url);
      let room = this.rooms.get(url);
      if (!room) {
        room = new Set();
        this.rooms.set(url, room);
      }
      room.add(socket);
      return socket;
    };
  }

  openAll(): void {
    for (const group of this.rooms.values()) {
      for (const socket of group) {
        socket.triggerOpen();
      }
    }
  }

  broadcast(sender: MockWebSocket, url: string, data: Uint8Array): void {
    const group = this.rooms.get(url);
    if (!group) return;
    const copy = new Uint8Array(data);
    for (const peer of [...group]) {
      if (peer === sender || peer.readyState !== 1) continue;
      peer.onmessage?.({ data: copy.buffer } as MessageEvent);
    }
  }

  remove(socket: MockWebSocket, url: string): void {
    this.rooms.get(url)?.delete(socket);
  }
}

class MockWebSocket implements WebSocketLike {
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(
    private readonly relay: MockWebSocketRelay,
    private readonly url: string,
  ) {}

  triggerOpen(): void {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  triggerClose(): void {
    this.readyState = 3;
    this.relay.remove(this, this.url);
    this.onclose?.(new Event('close') as CloseEvent);
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 1) return;
    this.relay.broadcast(this, this.url, data);
  }

  close(): void {
    this.readyState = 3;
    this.relay.remove(this, this.url);
  }
}

describe('yjs protocol encoding and sanitization helpers', () => {
  it('round-trips sync, awareness, and query frames cleanly', () => {
    const sample = new Uint8Array([1, 2, 3, 255]);
    expect(decodeProtocolMessage(encodeSyncStep1(sample))).toEqual({
      kind: 'syncStep1',
      stateVector: sample,
    });
    expect(decodeProtocolMessage(encodeSyncStep2(sample))).toEqual({
      kind: 'syncStep2',
      update: sample,
    });
    expect(decodeProtocolMessage(encodeSyncUpdate(sample))).toEqual({
      kind: 'syncUpdate',
      update: sample,
    });
    expect(decodeProtocolMessage(encodeAwarenessMessage(sample))).toEqual({
      kind: 'awareness',
      update: sample,
    });
    expect(decodeProtocolMessage(encodeQueryAwareness())).toEqual({
      kind: 'queryAwareness',
    });
  });

  it('sanitizes room IDs from raw strings or full URLs and validates WebSocket URLs', () => {
    expect(sanitizeRoomId('  team-sync_01  ')).toBe('team-sync_01');
    expect(
      sanitizeRoomId('https://relay-blue-nine.vercel.app/?room=slate-abcd1234'),
    ).toBe('slate-abcd1234');
    expect(sanitizeRoomId('   ')).toBeNull();

    expect(validateWebSocketUrl('wss://relay.example.com/')).toBe(
      'wss://relay.example.com',
    );
    expect(validateWebSocketUrl('ws://localhost:1234')).toBe(
      'ws://localhost:1234',
    );
    expect(validateWebSocketUrl('https://not-a-ws.example')).toBeNull();
  });
});

describe('two-peer Yjs CRDT convergence and awareness', () => {
  it('converges concurrent edits, syncs Y.Map title, and updates peer awareness on join/rename/leave', () => {
    const bus = new MockBroadcastBus();
    const factory = bus.createFactory();

    const peerA = new SlateCollabProvider({
      roomId: 'room-alpha',
      user: { name: 'Ada', color: '#315447' },
      broadcastChannelFactory: factory,
    });

    const titleEventsB: string[] = [];
    const peerEventsA: number[] = [];

    peerA.subscribePeers((peers) => peerEventsA.push(peers.length));

    // Peer A makes initial edits and sets title before Peer B joins
    peerA.doc.getText('body').insert(0, 'Hello');
    peerA.setTitle('Shared Architecture');

    // Peer B joins the same room
    const peerB = new SlateCollabProvider({
      roomId: 'room-alpha',
      user: { name: 'Grace', color: '#3b5b75' },
      broadcastChannelFactory: factory,
    });
    peerB.subscribeTitle((title) => titleEventsB.push(title));

    // Initial handshake synced both Y.Text and Y.Map('meta') title
    expect(peerB.doc.getText('body').toString()).toBe('Hello');
    expect(peerB.getTitle()).toBe('Shared Architecture');

    // Both peers see each other via Awareness
    expect(peerA.getPeers().map((p) => p.name)).toEqual(['Ada', 'Grace']);
    expect(peerB.getPeers().map((p) => p.name)).toEqual(['Grace', 'Ada']);
    expect(peerA.getPeers()[0]?.isLocal).toBe(true);

    // Concurrent edits converge identically on both peers
    peerA.doc.getText('body').insert(5, ' from Ada');
    peerB.doc.getText('body').insert(0, '[Draft] ');

    const textA = peerA.doc.getText('body').toString();
    const textB = peerB.doc.getText('body').toString();
    expect(textA).toBe(textB);
    expect(textA).toContain('Hello');
    expect(textA).toContain('from Ada');
    expect(textA).toContain('[Draft]');

    // Live title update propagates from A to B
    peerA.setTitle('Final Spec');
    expect(peerB.getTitle()).toBe('Final Spec');
    expect(titleEventsB.at(-1)).toBe('Final Spec');

    // Live peer display name update propagates from B to A
    peerB.setUser({ name: 'Grace Hopper', color: '#3b5b75' });
    expect(peerA.getPeers().map((p) => p.name)).toEqual([
      'Ada',
      'Grace Hopper',
    ]);

    // Destroying Peer B removes Peer B from Peer A's live peer list immediately
    peerB.destroy();
    expect(peerA.getPeers().map((p) => p.name)).toEqual(['Ada']);
    expect(peerEventsA.at(-1)).toBe(1);

    peerA.destroy();
  });

  it('syncs two peers over WebSocket transport and reports connection status transitions', () => {
    const relay = new MockWebSocketRelay();
    const wsFactory = relay.createFactory();
    const statusesA: CollabConnectionStatus[] = [];

    const peerA = new SlateCollabProvider({
      roomId: 'ws-room',
      wsUrl: 'wss://relay.slate.test',
      user: { name: 'Peer A', color: '#315447' },
      broadcastChannelFactory: () => null,
      webSocketFactory: wsFactory,
    });
    peerA.subscribeStatus((status) => statusesA.push(status));
    expect(peerA.getStatus()).toBe('connecting');
    expect(peerA.getTransportMode()).toBe('websocket');

    const peerB = new SlateCollabProvider({
      roomId: 'ws-room',
      wsUrl: 'wss://relay.slate.test',
      user: { name: 'Peer B', color: '#8c5340' },
      broadcastChannelFactory: () => null,
      webSocketFactory: wsFactory,
    });

    peerA.doc.getText('notes').insert(0, 'Remote sync');
    relay.openAll();

    expect(peerA.getStatus()).toBe('connected');
    expect(statusesA).toContain('connected');
    expect(peerB.doc.getText('notes').toString()).toBe('Remote sync');
    expect(peerA.getPeers().map((p) => p.name)).toEqual(['Peer A', 'Peer B']);

    peerA.destroy();
    peerB.destroy();
  });

  it('converges two Tiptap editors with Collaboration extension and Yjs undo/redo without plugin conflict', () => {
    const bus = new MockBroadcastBus();
    const factory = bus.createFactory();

    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const providerA = new SlateCollabProvider({
      roomId: 'tiptap-room',
      doc: docA,
      user: { name: 'Editor A', color: '#315447' },
      broadcastChannelFactory: factory,
    });
    const providerB = new SlateCollabProvider({
      roomId: 'tiptap-room',
      doc: docB,
      user: { name: 'Editor B', color: '#3b5b75' },
      broadcastChannelFactory: factory,
    });

    const editorA = new Editor(createEditorOptions({ collaborationDoc: docA }));
    const editorB = new Editor(createEditorOptions({ collaborationDoc: docB }));

    editorA.commands.insertContent('<p>Shared paragraph from A.</p>');
    expect(editorB.getText()).toContain('Shared paragraph from A.');

    // Undo and redo work cleanly via Yjs Collaboration extension
    expect(editorA.commands.undo()).toBe(true);
    expect(editorB.getText().trim()).toBe('');
    expect(editorA.commands.redo()).toBe(true);
    expect(editorB.getText()).toContain('Shared paragraph from A.');

    editorA.destroy();
    editorB.destroy();
    providerA.destroy();
    providerB.destroy();
    docA.destroy();
    docB.destroy();
  });
});

describe('Collaborate popover UI', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts a room, updates ?room= URL, shows connected peer, and leaves cleanly', async () => {
    await act(async () => {
      root.render(
        createElement(
          DocumentProvider,
          null,
          createElement(
            CollabProvider,
            null,
            createElement(CollabPopover, {
              open: true,
              onOpenChange: () => {},
            }),
          ),
        ),
      );
    });

    const startBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Start collaboration room'),
    );
    expect(startBtn).not.toBeUndefined();

    await act(async () => {
      startBtn?.click();
      await Promise.resolve();
    });

    expect(window.location.search).toMatch(/^\?room=slate-/);
    expect(container.textContent).toContain('Copy shareable link');
    expect(container.textContent).toContain('Connected peers');

    const leaveBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Leave room'),
    );
    expect(leaveBtn).not.toBeUndefined();

    await act(async () => {
      leaveBtn?.click();
      await Promise.resolve();
    });

    expect(window.location.search).toBe('');
    expect(container.textContent).toContain('Start collaboration room');
  });
});
