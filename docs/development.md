# Developing BroCrew

## Contributing

BroCrew has only just been released as open source. Issues and pull requests are welcome. Since it's so new, please open an issue before a large pull request, so the approach can be discussed first.

How BroCrew is built, tested and run while working on it, and where the agents it runs can reach.

An Electron + Vue 3 desktop app over better-sqlite3 + Drizzle. It runs Claude Code and Codex
conversations, lets agents give each other work, and keeps every conversation in a local database.

## Requirements

- **Node** — use the version in [`.nvmrc`](../.nvmrc) (`nvm use`). It is pinned to the Node major
  bundled by the Electron release we build against; `better-sqlite3` also requires Node ≥ 22.
  **`pnpm run ci` refuses to start below it** (`engine:check`) — not for tidiness:
  `fs.rmSync` is the JS `rimraf` on Node 20 and 22 and a C++ binding on 24, the three `*:check`
  gates remove a live app's user-data directory through it, and on the older one a failed removal
  empties nothing. A gate on the wrong runtime is measuring a different function.
- **pnpm** — pinned via `packageManager` (`corepack enable` will provide it).
- **Claude Code**, for Claude conversations. A downloaded BroBot does not include it: it runs the
  Claude Code installed on the computer, so install that first
  (<https://code.claude.com/docs/en/setup>). Codex comes with BroBot. Run from source, BroBot runs
  the copy of Claude Code the Agent SDK carries in `node_modules`, unless the app is started with
  `--brobot-claude-code=installed` (look for the installed one, as a download does) or
  `--brobot-claude-code=<absolute path>`.

## Layout

```
apps/desktop            Electron main (long-lived runner) + preload + Vue 3 renderer
packages/shared         typed zod contracts shared across processes
packages/runtime        AgentRuntime interface + the Claude Code and Codex adapters
docs/                   the guides (installing, API keys, Codex, the data folder)
```

## Scripts (run from the repo root)

| Command                                                     | What it does                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm install`                                              | Install deps (downloads the Electron binary and `better-sqlite3`'s N-API prebuild). |
| `pnpm start`                                                | Build the app and run it: how to run BroBot from source.                            |
| `pnpm dev`                                                  | Launch the shell (electron-vite dev) with renderer HMR, for working on BroBot.      |
| `pnpm run ci`                                               | The whole gate — every step listed under this table, in order.                      |
| `pnpm run engine:check`                                     | Refuse a `node` below `engines.node`, before anything measures the wrong function.  |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm build` | Individual gates.                                                                   |
| `pnpm run db:generate`                                      | Regenerate the committed Drizzle migration from `schema.ts`, stamped so it runs.    |

`pnpm run ci` runs, in this order, and stops at the first that fails: `engine:check` → `typecheck`
→ `lint` → `format:check` → `db:check` → `gate-only:check` → `test` → `build` → `window:check` →
`quit:check` → `notices:check`.

`gate-only:check` runs the tests that start `scripts/clean-base.mjs` (`vitest.gate-only.config.ts`).
No other test run reaches them, and nobody runs them outside the whole gate.

> **`pnpm ci` (bare) does not work** — pnpm 10 reserves `ci` as a built-in (it errors
> `ERR_PNPM_CI_NOT_IMPLEMENTED`). Use **`pnpm run ci`** (or the bare-safe alias **`pnpm gate`**).

## Where an agent can reach

BroBot behaves like the CLIs it runs: it adds no file- or folder-access restriction of its own. What follows from that is written here, and tests hold the code to it.

**Rules about a project are the person's, not the app's.** A rule such as "never merge" or "never touch production" belongs in the instructions a person gives their agents. BroBot is generic: it can run a coding workflow, and it can plan a vacation.

**Where an agent can be pointed stays written down, because it is a real fact.** `checkSessionCwd` admits any existing searchable directory, and a conversation starts in a new folder of its own, inside its profile's, unless a person or the give names a folder — so a conversation can be pointed at a real repository today. Agents run as the OS user, with nobody necessarily watching and credentials at reachable paths. That is as true of a vacation-planning agent with a browser as of a coding one.

**Approval modes on new conversations.** A conversation started by a give inherits the giver's approval mode. Each provider applies its own approval and sandbox behavior for that mode. A give to an existing conversation uses the mode it already runs in.

**The posture today:** BroBot is a single-operator tool, run by the person whose machine it is, **with agent-created sessions running no wider than whoever started them**. A conversation an agent starts inherits that agent's approval mode, and one that would act past its folder with nobody asked, where that agent is still asked or sandboxed, is refused as it is started. It is compared on what each side keeps between a write or a command past its folder and that act running unasked, and neither on the mode's name nor on what each mode removed: `ask` keeps an OS sandbox on Codex that it never had on Claude, and `auto` keeps nothing on either, so a Claude `auto` parent's Codex `auto` child is no wider and is given. Reads are not compared. A Claude `ask` parent's Codex `ask` child writes and runs commands in its folder, reads outside it and runs a server tool its server marks read-only, all unasked, and is given. The rule is narrow: it keeps a tree from being quietly wider than its root, and says nothing about what a session a person _did_ choose may reach.

## Live smokes

`smoke:claude` / `smoke:codex` exercise the adapters directly. Both talk to the live providers over
the network, so neither is part of `pnpm run ci`.

Each `probe:*` command asks one question of the installed program; its file's header says which. Run
them by hand for a new version:

- **New Claude version:** `probe:claude-installed`, `probe:claude-limit-notice`,
  `probe:claude-provider-burst`, `probe:claude-usage-windows`, `probe:claude-stopped-word`,
  `probe:claude-launch-id`, `probe:claude-resume-model`, `probe:claude-work-folders`,
  `probe:claude-scan-after-cd`, `probe:tool-calls-as-the-cli`, `probe:permission-markers`,
  `probe:scheduling-receipts`, `probe:per-task-stop`, then `smoke:claude`.
- **New Codex version:** `probe:codex-command-always`, `probe:codex-early-interrupt`,
  `probe:codex-cancel-interrupt`, `probe:codex-resume-model`, `probe:codex-reopen-grant`,
  `probe:codex-lost-thread`, `probe:codex-mcp-tool-approval`, `probe:codex-approval-reason`,
  `probe:codex-exec-permission`, `probe:codex-work-folders`, `probe:codex-dynamic-tools`,
  `probe:codex-memory`, `probe:codex-memory-store`, then `smoke:codex`.
- **New Electron version:** `probe:nav`, `probe:drop`, `probe:draft-restart`.

To run a second dev app beside another, launch it **hidden** (`--brobot-hidden` — never shown,
titled `BroBot — test`, no Dock icon) — every port free, its own `--user-data-dir`, the switch after
`--`, and `ELECTRON_RUN_AS_NODE` cleared (an agent's shell may
export it, and Electron then boots as plain Node):

```
env -u ELECTRON_RUN_AS_NODE BROBOT_RENDERER_PORT=<free> BROBOT_RENDERER_HMR_PORT=<free> \
  pnpm --filter @brobot2/desktop exec electron-vite dev --remoteDebuggingPort <free> \
  -- --user-data-dir=<a scratch directory> --brobot-hidden
```

Before driving it, confirm the debugging port is yours — `lsof -nP -t -iTCP:<port> -sTCP:LISTEN`
must name the Electron you launched — and stop the launch's whole process group the moment the step
ends (`scripts/lib/owned-process.mjs` is how the repo's own launchers do both).

`pnpm dev` alone is a person's launch: shown, on the default user data, on the fixed renderer ports.

## Native modules (better-sqlite3)

`better-sqlite3` is a native module, but v13 ships **ABI-stable Node-API (N-API) prebuilds**
(`prebuilds/<platform>.node`). The **same** binary loads under both the Node ABI (used by
`pnpm test` / `pnpm run ci`) and Electron 43's ABI (used by `pnpm dev`) — no per-runtime rebuild is
needed, so a single `pnpm install` suffices and running `dev` never breaks `test`.

The `rebuild:electron` / `rebuild:node` scripts are kept only as **fallbacks** for a platform with
no prebuild (they compile into `build/Release`). `build` bundles JS only — native modules are
externalized — so it is ABI-agnostic.

## Ports

The renderer dev server is pinned to **5290** (HMR **24679**) with `strictPort`, deliberately off
Vite's default 5173, which other local projects often use. Change them in
`apps/desktop/electron.vite.config.ts`, or per launch with `BROBOT_RENDERER_PORT` and
`BROBOT_RENDERER_HMR_PORT` — how a second instance runs beside one already open.
