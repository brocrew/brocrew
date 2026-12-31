# Repository plugin list and one-press installation

Production reads one fixed URL: `https://raw.githubusercontent.com/brocrew/brocrew/main/plugins/catalogue-v2.json`. Plugins come only from BroCrew’s repositories. The list is ordinary JSON served over HTTPS; there is no signing key, detached signature, bundled catalogue or bundled archive in the production path. Explicit local fixture sources remain available for tests. Catalogue structure and archive, manifest and file digests are checked by the package verifier.

## List format

`plugins/catalogue-v2.json` has `{format:2, entries:[...]}`. `plugins/catalogue.json` is an older, shorter list that stays published only for app versions up to 0.1.6. Each entry contains `id`, `name`, approved one-line `description`, immutable `version`, `minAppVersion`, `sourceCommit` and `targets`. Each target contains `os`, `cpu`, `url`, `sha256`, `bytes`, `compression` (`tar` or `tar.gz`) and `manifestSha256`. Release CI generates the byte count, digests and source commit; people do not calculate them or run install commands. The extra manifest pin preserves the existing strict package verifier and lifecycle journal.

The list is strict UTF-8 JSON, at most 1 MiB and 200 entries, with unique plugin ids and OS/CPU targets. Names/descriptions are bounded single lines. Minimum app versions are numeric major.minor.patch; archive support also requires the matching target. All target URLs are checked, including targets not selected on the current machine. Unsupported versions/targets are shown as Unavailable. Each entry lists only the targets its plugin ships, so an app host with no matching target shows it as Unavailable.

The app trusts the repository HTTPS response, not a signature. A compromised repository can publish a different plugin; this is the accepted first-party repository trust decision. Catalogue bytes are normalized into the existing release descriptor format and snapshotted by hash in the private global store. That exact admitted digest is passed in the immutable supervisor launch plan, never an agent/person IPC packet. Both main and supervisor recheck it. The vault records a catalogue digest rather than pretending it is a signature. Cached metadata can only select the exact archive/manifest pins supplied by the authenticated installation or newly admitted list; a later list description change does not revoke that installation’s package bytes. Exact installed archive/manifest digests, journal/tombstones and per-file checks still apply.

## What a plugin is for

Settings → Plugins shows beside a plugin's name which jobs the app would give it, "Speech to text" and "Read aloud", and its search finds them. It decides that by the same check the app uses before it gives a plugin the job. A plugin that offers none has no words.

For an installed plugin they come from its own manifest. Before installing, the app reads the manifest beside the archive, at the archive's address with `.json` in place of `.tar` or `.tar.gz`, and checks it against the list's `manifestSha256`. The page never waits for that file, and without it there are no words. The list itself says nothing about jobs: app versions refuse a list with a field they don't know.

### Speech choices

A package with a supported speech hook and its own explanatory text can appear in the
microphone picker (Speech to text), or in the picker beside Read aloud (Read aloud).
These choices live beside the actions. The filters in Settings → Plugins describe
the package's capabilities.

For those declared directions, the app asks the installed plugin's admin server
for `GET /v1/speech-readiness` with the existing workspace header. The reply is
a JSON object with optional `dictation` and `speaking` fields. Each is either
`{"ready":true}` or `{"ready":false,"reason":"Set up the plugin to dictate."}`.
Use a short reason a person can act on. Readiness describes known local setup.
The app refreshes the plugin choices on opening the picker. An explicit unready
reply removes that direction from the choices. A missing or unusable reply leaves the
declared hook offered. A saved selection stays selected, with the plugin's reason
shown when available. If setup changes before use, return the reason from the
ordinary speech or transcription action.

## Download and install

The list URL and host policy are app-owned. Archive URLs must be credential-free HTTPS port 443 GitHub release URLs under `/brocrew/<repo>/releases/download/<tag>/<asset>`. The shared downloader allows at most three redirects. Only chains starting at an allowed BroCrew release URL may use the exact asset hosts `release-assets.githubusercontent.com` and `objects.githubusercontent.com`; neither asset host is a starting URL. Every return to GitHub must still use an allowed BroCrew release path. The fixed raw list URL may redirect only to itself, never to another URL or host. No runtime GitHub token, cookies, Authorization header, referrer or URL/query logging. Each request has one deadline and consuming byte cap. List loading is bounded to five seconds; archive transfers stop only after thirty seconds without receiving bytes, not after a fixed total duration. An archive must match its exact list size/SHA256 before staging, then its manifest and every payload file are checked by the existing bounded USTAR/gzip verifier.

Settings → Plugins is available after the production facade starts. A successful list/controller connection supplies cards and agent instruction discovery. Install needs one press: download, digest checks, stage, readiness, global activation and receipts use the existing lifecycle. No second dialog, key setup or terminal command. Uninstall retains profiles/downloads and preserves the existing deny-first, tombstone, revoke, retirement and exact-run cleanup rules.

A private or missing list, no network, invalid metadata, an unapproved URL or a wrong digest returns only `Plugin unavailable. Try again.` and grants no calls or half-install. Known cards become Unavailable on connection loss. There is no production fallback to a local folder, a token or a bundled demo. If the list can't be fetched at the start, installed plugins run from their own verified packages, with their names from the last list saved. No install or update can be started until the list has been fetched; one already confirmed and cut off is finished or undone from the disk, as at every start. The app looks for the list whenever Settings → Plugins opens, and once a minute while plugins are installed. A person retry reloads a failed list/connection without restarting the app; successful leases are reused and unknown owner cleanup still fences replacement. Normal agents and app startup continue. The catalogue is admitted at app startup, and a requested refresh fetches it again for the running supervisor.

## Source and releases

Each `plugins/<id>` folder remains the app integration-test source for its plugin. `scripts/export-<id>-plugin.mjs` prepares a history-free, allowlisted standalone source repository, excluding installed dependencies and the app-specific archive integration test. Its own fake-service/UI/release tests remain. The standalone release workflow (one template, `scripts/plugin-release-files.mjs`) runs only in that plugin's own `brocrew/brocrew-plugin-<id>` repository, builds with Node 22.23.3 and hook-free locked dependencies, canonicalizes the gzip OS byte to 255 (with a pinned ten-byte header), and attaches one `<id>-<os>-<cpu>.tar.gz` per target the plugin ships, that archive's own manifest as `<id>-<os>-<cpu>.json`, and `plugin-list-entry.json` to its versioned release. All archives come from the same source and commit; each manifest names exactly its own target. The generated list entry is promoted to `plugins/catalogue-v2.json` in brocrew. It must be the entry from the exact published archive; a changed release needs a new version.

Tests use an explicit local list/archive adapter with the same format and pins. index.ts never passes that fixture input. Profile Apply remains person-only, revision-checked and scoped to fixed Create 201 / flags 200 / Open 202 admin actions; a consumed intent is never replayed automatically. Internal lease/person/broker capabilities remain private authentication, not a signing-key setup step for a person.

## Existing installs that cannot be admitted

Unavailable owner attachment no longer means the plugin is absent. Main observes the existing global journal under its existing exclusive rule for display only, without reclaim, file creation or new admission. A committed install remains `installed:true`; an interrupted first install or unreadable/busy evidence is unknown (`installed:null`), never permission to install. A genuinely absent install remains false. This hint does not start code, authorize a call, or replace the supervisor's checks.

For an installed or unknown unavailable plugin, Settings shows “{plugin} can't start right now.” and “Try again”. Retry detaches person control with its acknowledgments, then runs the existing catalogue/connect/attach path. It never invokes Install or Uninstall, changes profile data, or takes over a blocked owner. Failure keeps the line and adds “Restart BroCrew if this keeps happening.” Raw exceptions remain private. Pending retry cleanup also completes before normal quit closes the person channel. Other agents continue using their existing supervisor admission rules.
