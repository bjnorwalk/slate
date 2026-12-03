# Slate

A calm rich-text workspace with multi-document local persistence, slash commands, Markdown/JSON import & export, and real-time Yjs collaboration.

[Open the editor](https://relay-blue-nine.vercel.app/) · [Architecture](docs/architecture.md) · [Editor-engine decision](docs/adr/0001-editor-engine.md) · [Roadmap](docs/roadmap.md)

![Slate editor with selected bold text and its contextual formatting toolbar](docs/images/demo.jpg)

Selecting text reveals inline controls close to the text you're working on. The workspace adds multi-document switching, slash commands, a `Cmd/Ctrl+K` command palette, word/character counts, and live Yjs collaboration on top of the same quiet canvas.

## What's implemented

- **Multi-document local workspace & recovery:** Create, rename, search, duplicate, and delete browser-local documents with automatic migration from legacy v1 storage (`slate.document.v1` → `slate.workspace.v2`). Editable document titles update the breadcrumb and sidebar live. Failed writes, storage unavailability, unreadable records, and cross-tab conflicts surface an inline recovery notice with retry and draft/raw-data download actions.
- **Markdown & JSON serialization:** Export the active document as `.md` or structured `.json`, and import `.md`, `.markdown`, or `.json` files (validated against Slate's ProseMirror schema with unsafe link protocols stripped). Live word and character counts sit alongside save/sync status in the footer.
- **Slash command menu (`/`) & `Cmd/Ctrl+K` command palette:** Type `/` at the start of a line or after whitespace to filter and insert headings (`H1`–`H3`), paragraphs, bullet/ordered lists, blockquotes, code blocks, or horizontal rules via keyboard or click. Press `Cmd/Ctrl+K` (or click **Commands** in the footer) to jump between documents, create a new document, toggle light/dark themes, export Markdown/JSON, or open Collaboration.
- **Real-time Yjs collaboration:** Start or join a collaboration room from the header **Collaborate** popover (or open a `?room=<id>` link). Edits and document titles (`Y.Map('meta')`) converge via Yjs CRDT with live peer presence badges and editable display names. Cross-tab sync works out of the box via `BroadcastChannel`, and cross-device sync is supported when configured with `?ws=wss://...` or `NEXT_PUBLIC_SLATE_WS_URL`.

## Try it in one minute

1. Open [Slate](https://relay-blue-nine.vercel.app/), click the title to rename the document, and type `/` on a new line to insert a heading, list, quote, or code block.
2. Select a phrase to reveal the contextual toolbar and apply bold, italic, code, or a link.
3. Press `Cmd/Ctrl+K` to jump across documents, toggle light/dark themes, or export `.md` / `.json`.
4. Click **Collaborate → Start collaboration room**, copy the `?room=` link, and open it in a second browser tab to see live Yjs CRDT convergence and peer presence badges.

## Engineering work in this repository

The project implements the workspace shell, multi-document persistence and v1→v2 migration, Markdown/JSON serialization, formatting and slash-command controls, `Cmd/Ctrl+K` quick switcher, custom Yjs sync/awareness provider, and automated Vitest suites. Tiptap, ProseMirror, and Yjs supply the editing engine, document model, and CRDT primitives.

## Architecture

```text
Next.js application (apps/web)
  └─ Workspace shell, sidebar switcher, Cmd/Ctrl+K palette & header
       ├─ Documents feature
       │    ├─ Multi-doc workspace store (v2 + v1 migration) & recovery
       │    └─ Bidirectional Markdown & JSON serialization + stats
       ├─ Collaboration feature
       │    ├─ Yjs binary sync/awareness protocol & SlateCollabProvider
       │    └─ BroadcastChannel (cross-tab) + optional WebSocket transport
       └─ Editor feature
            ├─ Block toolbar, selection BubbleMenu & floating `/` SlashMenu
            ├─ Tiptap lifecycle, schema extensions & Collaboration binding
            └─ ProseMirror document, selection and history (local or Yjs)
```

The web app lives in `apps/web`; shared TypeScript configuration lives in `packages/config`. Feature directories separate workspace chrome, local document storage, collaboration transport, and editor interactions.

## Key decisions and tradeoffs

- **Use an established editing engine and CRDT.** Tiptap and Yjs avoid reimplementing selection, clipboard handling, history, and concurrent text merging from scratch. In collaboration mode, StarterKit's local `undoRedo` is disabled so `@tiptap/extension-collaboration` owns undo/redo without plugin conflicts.
- **Keep persistence separate from the editor instance.** The documents feature validates every imported or restored record against the active ProseMirror schema before mounting content. Unreadable records remain untouched so users can recover raw bytes.
- **Zero-backend local-first defaults with optional relay.** Browser-local multi-document storage and `BroadcastChannel` collaboration require no external server to run locally or on static hosting, while the standard Yjs binary protocol allows connecting any `y-websocket`-compatible relay via `NEXT_PUBLIC_SLATE_WS_URL` or `?ws=`.

## Current limits

- Browser-local storage is per-browser and per-origin, not a cloud backup: clearing site data removes local documents, and storage quotas still apply.
- Cross-tab collaboration syncs immediately without a backend; cross-device collaboration requires supplying a `y-websocket`-compatible relay URL (`NEXT_PUBLIC_SLATE_WS_URL` or `?ws=`).
- Server-side accounts, permissions, inline comments, and document version history remain future milestones.

## Run locally

Use Node.js 24.x and pnpm 10.34.6. Both versions are recorded in the repository.

```sh
npm install --global pnpm@10.34.6
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). No environment variables or external services are required. To connect a remote Yjs WebSocket relay by default, set `NEXT_PUBLIC_SLATE_WS_URL` (see `.env.example`) and keep populated `.env` files out of Git.

| Command             | Purpose                                       |
| ------------------- | --------------------------------------------- |
| `pnpm dev`          | Start the development server                  |
| `pnpm start`        | Serve an existing production build            |
| `pnpm check`        | Run formatting, lint, types, tests, and build |
| `pnpm format`       | Format code and documentation                 |
| `pnpm format:check` | Check formatting                              |
| `pnpm lint`         | Run ESLint with no warnings allowed           |
| `pnpm typecheck`    | Generate route types and check TypeScript     |
| `pnpm test`         | Run Vitest tests                              |
| `pnpm build`        | Create a production build                     |

The Makefile provides the same checks. Automated tests cover editor content, formatting, links, selection state, slash commands, multi-document CRUD and v1→v2 migration, local save recovery, Markdown/JSON round-trips, and two-peer Yjs CRDT convergence & awareness.

## Repository

```text
apps/web/           Next.js application
  src/app/          Routes and root layout
  src/features/     Workspaces, documents, collaboration, and editor
  src/styles/       Tokens and global styles
packages/config/    Shared TypeScript settings
docs/               Architecture, design, roadmap, and decisions
.github/workflows/  Frontend CI
```

## Documentation

- [Contributing](CONTRIBUTING.md)
- [Architecture](docs/architecture.md)
- [Design system](docs/design-system.md)
- [Roadmap](docs/roadmap.md)
- [Editor engine decision](docs/adr/0001-editor-engine.md)

## License

[MIT](LICENSE).
