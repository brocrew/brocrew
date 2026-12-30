# WhatsApp plugin source

## 0.1.13

- Ask an agent to follow a WhatsApp group.
- New messages reach that conversation, including after reopening BroCrew.
- See which conversations follow each group in WhatsApp settings.

Requires BroCrew 0.2.71 or newer.

A one-time port of the WhatsApp bridge and server from whatsapp-mcp (MIT, Copyright (c) 2025 Luke Harries; its notice is in `bridge/UPSTREAM-LICENSE` and ships in the package's `licenses/`), with the group-sending and file-typing checks of the source project that ran it. It has no runtime dependency on either. Only code was copied: no WhatsApp session, keys, message store, contacts or media. `COPY-INVENTORY.json` records each copied file, its source digest and its destination; `UPSTREAM-CHANGES.md` says what changed.

## What it does

- **Linking.** The settings page shows a fresh QR code. The phone scans it, and this plugin becomes one of its linked devices. "Log out" removes the device from the phone's linked devices, through WhatsApp, and deletes the session, the messages it kept and the media it downloaded. If WhatsApp can't be reached within about 25 seconds, only the plugin's side is cleared: the device can no longer be used, and the page says to remove it on the phone too. A log out the app quits during is finished at the next start. Uninstalling logs out first, then deletes all of the plugin's data.
- **Reading** (`list_chats`, `read_messages`, `search_messages`, `search_contacts`, `get_media`) can read every chat while "Read conversations" is on. It is off at first. Groups whose "Can write" is on stay readable, including their messages and media, while global reading is off. Contact search needs global reading. These choices apply to all agents. A location, contact, poll, event or sticker is read as one line that starts with its kind in brackets; a kind the plugin can't read says so. An edited message is read with its new words after `[Edited]`; one deleted for everyone as `[Deleted message]`. Neither gives a notice, so an agent that read the first words isn't told. Reactions and votes are not listed.
- **Sending** (`send_to_group`) goes only to groups whose "Can write" the person turned on; never to a person. Send text or one file with a caption; WhatsApp handles its own message-length limits. `list_groups` names the groups that can be written to.
- **Files to send** must be in the plugin's `files` folder (an absolute path, shown in the tool's description). The bridge checks the file's type from its bytes.
- **Every refusal** gives the agent a fixed line.

## Parts

- `src/`: the Node server. MCP at `/mcp` with the tool token; health and the settings page's routes (`/v1/...`) with the person's token. Loopback only, and any request with an Origin is refused.
- `bridge/`: a Go program (whatsmeow, with a pure-Go SQLite) that holds the WhatsApp session. The server starts it with a per-run token on its standard input, talks to it over loopback, and restarts it if it stops. It writes only inside the plugin's private folder.
- `ui/`: the settings page.

## Build and check

Node 22 and Go 1.27.2. In this folder, run `npm ci --ignore-scripts --no-audit --no-fund`. From the repository root, run `BROCREW_GO=/absolute/path/to/go1.27.2/bin/go BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) node plugins/whatsapp/build.mjs /absolute/fresh/output darwin-arm64` (or `win32-x64`). The bridge is built with `CGO_ENABLED=0 -trimpath -buildvcs=false -ldflags="-s -w -buildid="`, so the same commit and Go give the same archive bytes.

Tests use a fake bridge and made-up chats; none starts WhatsApp. From the repository root: `pnpm exec vitest run --config plugins/whatsapp/vitest.config.ts`, and in `bridge/`, `go test ./...`.

## Host attachment

The app's plugin host supplies `BROCREW_WHATSAPP_DATA` (the data root), `BROCREW_WHATSAPP_AUTH` (a readable JSON file with distinct `mcpToken` and `adminToken`) and `BROCREW_WHATSAPP_PORT` (default 0). The package never makes a production credential. The bridge program is copied from the package into `<data>/bin/` as an executable.

Archives are built for macOS on Apple silicon and for Windows x64. On Windows the program is `whatsapp-bridge.exe`. Ordinary OS permissions govern access on each platform; the host and bridge do not tighten existing folders or require owner-only access.

The Groups list puts groups with Can write on first, then sorts each part by name.
Filter groups matches names without case. Refresh asks the bridge for the current
groups, bypassing its 30-second cache; only the Refresh button waits for the answer.
The page keeps its own stylesheet because the app hosts it in an isolated view.
