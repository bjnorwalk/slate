# Roadmap

Slate evolves in small, reviewable milestones with strict formatting, lint, type, test, and build gates at every step.

## Implemented phases

| Phase                                 | Status      | Result                                                                                           |
| ------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------ |
| 1 — Repository                        | Implemented | pnpm workspace, strict TypeScript, checks, docs, and CI                                          |
| 2 — Workspace shell                   | Implemented | Document canvas, collapsible sidebar, themes, and responsive layout                              |
| 3A — Editor                           | Implemented | Tiptap schema, placeholder, document typography, and tests                                       |
| 3B — Formatting                       | Implemented | Shared commands, block controls, active state, and undo/redo                                     |
| 3C — Selection toolbar                | Implemented | Inline controls, link editing, selection/focus behavior, and positioning                         |
| 4 — Local autosave and recovery       | Implemented | Browser-local document persistence, accurate save status, and recovery actions                   |
| 5 — Multi-document workspace & export | Implemented | Editable titles, v1→v2 migration, sidebar CRUD/search, `.md`/`.json` import/export, word counts  |
| 6 — Slash commands & Command palette  | Implemented | Floating `/` block menu with keyboard/mouse control and `Cmd/Ctrl+K` quick switcher modal        |
| 7 — Real-time Yjs collaboration       | Implemented | Yjs CRDT sync (`BroadcastChannel` + optional WebSocket), `Y.Map` title sync, live peer awareness |

## Next milestones

1. **Keyboard polish & browser E2E checks:** Add Playwright browser tests covering native selection, focus return across modals/menus, link submission, lists, soft breaks, and code-block exit, plus platform-appropriate shortcut hints on toolbar controls.
2. **Hosted real-time relay & persistence backend:** Add a dedicated WebSocket synchronization service with durable snapshots, room persistence, and reconnection metrics.

## Later work

- Accounts, permissions, and shareable read/write access controls.
- Inline comments, suggestions, and review threads.
- Visual document history, diffs, and point-in-time restoration.
- Document branching, comparison, and merge review.
- Load testing, synchronization metrics, and measured performance benchmarks.
