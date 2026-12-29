# Chrome plugin source

A browser server that lets agents use Google Chrome with its own separate profiles. Its first version was copied once from an earlier browser server, and it has no runtime dependency on that project. `COPY-INVENTORY.json` records each copied code file, its original digest, and its destination. Unit fixtures use fictional profiles.

## Build and check

The package requires Node 22 and installed Google Chrome on macOS arm64 or Windows x64. It does not download Chrome. In this folder, run `npm ci --ignore-scripts --no-audit --no-fund`. From the repository root, run `BROCREW_PLUGIN_SOURCE_COMMIT=$(git rev-parse HEAD) node plugins/chrome/build.mjs /absolute/fresh/output`. The output must not exist. This produces a flat runtime: bundled MCP SDK/Express, one pinned `node_modules/playwright-core`, licenses, UI assets, a complete `plugin.json`, and uncompressed USTAR. No symlinks, scripts/hooks, native builds or shell recipes are shipped. Build/dependency tools and source are not in the archive. Package versions are pinned in package-lock.json.

Run the fake-only controls from the repository root: `BROCREW_CHROME_TEST_ARTIFACT=/absolute/fresh/output pnpm exec vitest run --config plugins/chrome/vitest.config.ts`. They exercise authentication, profile enable/window controls, tools and typed tabs through a fake browser, then verify the actual archive with the app’s pure verifier and SHA-256 package checks. They never start Chrome. No catalogue is published by this build; fixture-release.json is test metadata with an invalid example URL.

## Host attachment

The Node host supplies `BROCREW_CHROME_DATA` (an absolute data root), `BROCREW_CHROME_AUTH` (an absolute JSON file containing distinct mcpToken and adminToken strings, each 32–4096 non-whitespace printable characters), and optional `BROCREW_CHROME_PORT` (default 0). These are server-side configuration only. The supervisor creates the auth file; this package never generates a production credential. The executable refuses missing or invalid inputs and links at the auth leaf, while ordinary OS permissions govern access. It does not tighten existing folders or refuse readable files because other users may read them. Data, profiles, files and downloads stay under the supplied root. Directory kind and path checks remain, and queued actions recheck the person's profile and Settings choices. There is no fallback to another browser or workspace. Data remains when the executable stops.

Start with supplied Node: `node /verified/package/server.mjs`. All HTTP binds are loopback. MCP is `/mcp` with the tool token. Health `/healthz`, profile admin `/v1/profiles` and typed tab snapshot `GET /v1/tabs` require the distinct person-admin token; Origin-bearing requests are denied everywhere. Neither token is sent to UI or tools. BroCrew's plugin host keeps those credentials private and enforces person-only admin. Profiles start disabled. Person admin can create/enable a profile or open its window; agents cannot enable profiles. Open window launches the installed Chrome into that private profile; it does not wait for sign-in or reserve a person-step session. Stop with SIGTERM/SIGINT; the ported shutdown handler closes owned profiles and saves visible-session metadata. The plugin host checks that child processes have exited.

Tabs return `{tabs:[{id,profile,url,title}]}`, capped at 200, title at 512 characters and URL at 2048. URLs omit credentials/query/fragment; closed/old generations are excluded. Tool calls retain the ported tab-generation and profile checks. No resources/prompts are advertised.

## UI adapter boundary

The assets use only the contract’s window DOM packets: read/subscribe/unsubscribe/proposeConfig, no plugin preload, app global, network API or credential. BroCrew's plugin host maps read `{surface:"chrome"}` to an authenticated admin snapshot `{configRevision,profiles,tabs}` and returns data-only replies: `{channel,requestId,ok,data}`, or `{channel,requestId,ok,error}` when a call fails. It validates method schemas and revision before a BroCrew-owned confirmation; only then may it map create-profile/set-enabled/open-window to the corresponding admin endpoints. The package page proposes actions; it cannot apply changes itself. The plugin host enforces UI origin, sender, incarnation and lease. The refresh is bounded to one request at a time, every 1.5 seconds. Views render all dynamic labels with textContent.

`manifest-template.json` contains the complete static UI text and method schemas.

The path checks do not provide atomic protection against concurrent directory replacement during download placement.

## Window targeting and local files

`open_tab` accepts `windowOf:tabId` to join a live tab's window in the same profile, or
`newWindow:true` for a separate visible background window. Otherwise Chrome chooses its most recently active available window. If that differs from the
last tool-used window, the result includes a placement note. Listing tabs does not focus Chrome. Both
`open_tab` and `list_tabs` return a numeric `windowId`; it is an observation, not a selector, and
can change after a restart. Conflicting selectors and dead/foreign anchors are refused.

Chrome always runs visibly. `show_tab` brings an existing tab and window to the front without
restarting Chrome or reopening other tabs. There is no `hide_tab` or `visible` argument.
If work after tab creation fails, `TAB_CREATED <id>` identifies the existing tab; use that id
instead of opening another. `NAVIGATION_FAILED <id>` includes the current URL and original error.

`open_tab` and `navigate` accept HTTP(S), `file:` URLs, native absolute paths and `about:blank`.
Native paths are encoded as file URLs, preserving spaces, Unicode, `#` and `?`; relative and tilde
paths are rejected. Chrome and the OS determine local-file access; navigation has no upload-root
allowlist. The separate
`download_url` transport stays HTTP(S)-only, including redirects; upload/download guards remain.

Background opening grants no user activation and never activates a Chrome window. Its
launch policy suppresses Chrome's startup window; Chrome's own popup blocker stays on. Ordinary
opens and separate background windows request inactive CDP creation. An explicit `windowOf` asks
the BroCrew helper (below) for an inactive tab in that window. When the helper is unavailable,
turned off, or refuses placement, `WINDOW_TARGET_UNAVAILABLE` reports the failure without a
fallback creation. A misplaced helper tab is closed and reported as `WINDOW_TARGET_MISMATCH`.
A helper call that may still create a tab is never followed by a second
creation: it fails, and a late tab is closed. Internal tabs are not admitted until they resolve.
Failed creations retain exact page ownership even if they navigate; incomplete cleanup is
reported. Each of 64 operation slots retains every dispatched creation until it resolves.

The BroCrew helper is one built-in extension (`helper/`: a manifest with a fixed key, and a worker
with a short, versioned list of jobs: placing a tab, showing the profile's current name in the menu
of its toolbar icon, and holding the person's blocked sites). Its permissions are `contextMenus`, for
that menu line, and `declarativeNetRequest`, for blocking. The worker's file name carries its content,
because Chrome goes on running a stored worker of the same name after an update.
In every profile with extensions allowed, and in temporary ones, the plugin copies the two shipped files into the
profile folder after checking their hashes, and loads them with `Extensions.loadUnpacked` over its
own debugging pipe (launched with `--enable-unsafe-extension-debugging`); no web store, policy or
person step is involved. Chrome drops a helper loaded this way at its next start, so it is loaded
at every launch, which also updates it. When the person switches it off in `chrome://extensions`,
the plugin notices (or reads Chrome's record of the last session before Chrome starts and forgets
it), remembers it in `profiles.json` and stops loading it. The Chrome panel then shows "Helper
off." with "Turn on", which installs it again: at once in a running visible profile, else at
the profile's next launch, where it takes precedence over Chrome's older record. A removed helper comes back at the next launch. `list_extensions` marks it `builtIn`. Profiles
where the person turned extensions off have no helper. Sync and extensions are on by default
(temporary profiles excepted); profiles made before that were switched on once. At capacity, creation refuses
until cleanup resolves or the profile closes; it never restarts a live profile automatically. The opt-in
`BROCREW_CHROME_RUNTIME_TEST=1` tests load real local files with a test-only headless launch argument
and do not prove native focus. Never use real or signed-in profiles for those checks.

No test here measures macOS frontmost-app or Space changes.

## Blocked sites

Settings keeps one list of sites that stay closed in every profile and workspace, for agents and the person. A site covers everything in front of it. The list is `blockedSites` in the shared registry; an older plugin keeps it there when it writes, but doesn't block. The BroCrew helper sets it as one session rule (`declarativeNetRequest`: pages, frames and embedded objects) in each running Chrome, at once when it changes and otherwise before an agent's next step there. Chrome keeps the rule while the helper sleeps.

A site visited before can answer from a service worker it keeps in Chrome. No request is made then, so the rule never sees it. With each new list the plugin therefore removes the service workers of the listed sites. Cookies and other sites are left alone, so nobody is signed out.

While the list has sites, Chrome starts without a window of its own on macOS too, as it always does on Windows. Otherwise tabs it brings back from the last time would load before the rule is there.

Every profile gets the helper, temporary ones too, also while the list is empty: they no longer start with Chrome's extensions switched off. Where Chrome can't hold the list (Extensions or the helper is off, or the helper doesn't answer), agents can't use the profile and are told why. The person's own window still opens there, and Settings names those profiles. `download_url` doesn't go through Chrome, so the plugin checks each address itself. `get_settings` shows agents the list. No tool changes it.

It stops mistakes, not an agent set on getting around it. What it doesn't stop:

- data an allowed page fetches by script;
- a page already open, until it loads again;
- a tab Chrome brings back, once, if the site was listed while that profile was closed and answers from its service worker;
- a listed site inside another site's page, if it set up a service worker there before. Chrome keeps those apart by the outer site and can't be asked for them.

## Profiles across workspaces

With a host supporting `shared-data-v1`, permanent Chrome profiles live in the host-provided,
verified `shared/chrome` namespace once the released platform signal enables it. Settings lists the same profiles in every eligible workspace.
On/off applies to the current Chrome owner/root. Pinned roots each have their own switch; workspaces using the default root share one switch in v1. The default owner also sees the machine-wide list. Sync, extensions, Chrome settings and the
BroCrew helper belong to the profile in every workspace. New profiles are on in the creating
workspace and off elsewhere. Temporary profiles, saved files and downloads stay
local; while the shared facade is enabled, unmigrated local profiles use stable `local-…` names to prevent collisions with shared names.

A profile can run in one workspace at a time. The other workspace sees “in use in <workspace>”.
Settings changes to launch configuration apply at the next
launch; permission revocation fences queued and subsequent browser commands immediately.
Only the person can delete a permanent profile. The confirmation lists its enabled workspaces
and binds to its immutable identity and current registry revision. Any held lease prevents delete.
An interrupted deletion remains visible and reserves its name until a confirmed retry succeeds.

Migration of older per-workspace profiles is **on for macOS and Windows**. A platform signal in the
plugin bundle (`src/sharedProfilesRelease.ts`) turns it on for each operating system. Unknown platforms
stay off, and so does a missing or malformed signal.
With the platform off, the entire shared facade stays off: local names, list and storage remain unchanged, with no `local-…` aliases. A release with the platform on switches the shared facade and migration on together. The journal then reserves a collision-free name, renames the same directory,
durably retires the local record, then publishes it. It never copies Chrome data or signs anyone
out. EXDEV leaves the original local profile usable. Ambiguous/missing/replaced folders remain
reserved for recovery. No rollback to the old per-workspace storage format is supported after
migration. Folder/inode fixture tests cover the filesystem behavior; they do not cover whether a
sign-in survives.

## Downloads

In a visible Chrome window, downloads started during an agent call stay in the plugin's private folder; other downloads go to your normal Downloads folder and stay in Chrome's download list. An agent download still in progress when the browser closes is discarded.
