# Google plugin source

Reading Gmail and Google Drive, making drafts and saving new files, for agents, in the Google accounts the person links. Written for BroCrew; no code copied from elsewhere. It has no runtime dependency on any Google library: it calls Google's REST API with `fetch`. Why not `google-auth-library` and a mail library, measured on 11 Dec 2026: `google-auth-library` 11.4 brings 21 more packages (gaxios, node-fetch with its polyfills, jws, gcp-metadata and others) and adds about 296 KB to the minified server, plus their licence notices; Nodemailer's mail composer adds about 139 KB. Our own code for the same jobs is `google.ts` (token refresh, revoke, retry, 9 KB), the token exchange in `signIn.ts` and `mime.ts` (3 KB). The library would still leave the loopback listener, the account list, the `invalid_grant` flag and the Google fake for tests to us, and its HTTP layer is not the plain `fetch` the tests replace. If a later Google change makes the hand-written part grow, switch to the library then.

## What it does

- **Linking.** Settings → Plugins → Google has one **Connect account** button, and a **Copy link** beside it for a person who wants to sign in in another browser: it starts the same sign-in without opening a browser and puts its address on the clipboard (a sign-in already waiting keeps its own address, so the copy is the link Connect opened). Connect opens Google's sign-in in the default browser (an OAuth "Desktop app" client, authorization code with PKCE). Google comes back to a one-time listener on `127.0.0.1` that lives until the person finishes, cancels, presses Connect again, or five minutes pass. The refresh token is kept as plain text in `accounts.json` in the plugin's folder, where any program running as the person can read it. Several accounts can be linked; an account is a row, and **Disconnect** deletes the row and revokes the token at Google. Uninstalling revokes every account first; if a sign-in was still waiting on Google, its outcome is unknown, so the removal notice tells the person to check Google's third-party access. An ended sign-in never revokes anything itself: Google ends every grant of the account for this app when any token is revoked, which would end a newer link of the same account.
- **Granular consent.** Google lets the person untick scopes. The row says what was allowed (Gmail, Drive), and a tool that needs the other refuses with a fixed line.
- **Reconnect.** When Google ends an account's access (`invalid_grant`), the account stays, flagged, under "Needs attention". It is never dropped silently. **Connect again** signs in with that address as the hint.
- **Gmail** (`gmail_search`, `gmail_read`, `gmail_labels`, `gmail_download_attachment`, `gmail_list_drafts`, `gmail_create_draft`, `gmail_update_draft`, `gmail_delete_draft`). **There is no send tool**, and no tool that deletes or edits a message (only drafts can be deleted). Drafts can reply into a thread and carry attachments, up to 25 MB in all.
- **Drive** (`drive_search`, `drive_list`, `drive_get_file`, `drive_download`, `drive_save_file`, `drive_create_folder`). Nothing is changed, deleted or shared: `drive_save_file` only makes new files. Google documents download as text, sheets as csv, slides as pdf, or as the format asked for.
- **Accounts.** Every tool takes an optional `account` (an email). With one account it is picked; with several the tool says which exist. `list_accounts` lists them. There are no per-agent or per-account switches: a linked account is open to every agent.
- **Files.** Agents name a file to attach or save by its absolute path, like any other file they can read; a Drive save is streamed from disk, so there is no size limit of our own; attachments are limited to Gmail's 25 MB in all, checked from file sizes before any file is read. Downloads go to the plugin's `downloads` folder.

## Scopes

`gmail.readonly` and `gmail.compose` (compose is what makes drafts; the plugin never calls the send endpoints), `drive.readonly` (read everything) and `drive.file` (save what the agent creates), plus `openid email` to learn the address. The Gmail and Drive scopes are Google's restricted ones, so an unverified app shows Google's "hasn't verified this app" screen and is limited to 100 accounts. This is accepted for personal use.

## The Google client

`oauth-client.json` holds the id and secret of the Desktop-app client in BroCrew's Google Cloud project. Google issues a secret to Desktop clients and says it is not confidential, and calls it optional at sign-in; it is sent only when set, and ships in the package. Both are empty in the source. The release workflow writes them from one repository secret (`GOOGLE_OAUTH_CLIENT`: the Desktop app client JSON that Google's console gives) before it builds, so the public archive carries them. A build with no id (any build made from the source alone) says "Google sign-in is not set up in this build." and opens no browser. The archive is offered to Apple-silicon Macs only: Windows x64 builds and verifies, but has not been run on Windows.

## Parts

- `src/`: the Node server. MCP at `/mcp` with the tool token; health and the settings page's routes (`/v1/...`) with the person's token. Loopback only; any request with an Origin is refused.
- `ui/`: the settings page, with the shared styles and RPC glue from `plugins/shared/ui`.
- `test/`: tests run against `fakeGoogle.ts`, a stand-in for Google with made-up mailboxes and Drives. Nothing in them signs in to Google.

## Build and check

Node 22. In this folder, run `npm ci --ignore-scripts --no-audit --no-fund`. From the repository root, run `BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) node plugins/google/build.mjs /absolute/fresh/output darwin-arm64` (or `win32-x64`). The package is plain JavaScript, so both archives hold the same files.

Tests: from the repository root, `pnpm exec vitest run --config plugins/google/vitest.config.ts`.

## Host attachment

The app's plugin host supplies `BROCREW_GOOGLE_DATA` (the data root), `BROCREW_GOOGLE_AUTH` (a readable JSON file with distinct `mcpToken` and `adminToken`) and `BROCREW_GOOGLE_PORT` (default 0).
