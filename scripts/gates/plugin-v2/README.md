# Plugin review

BroCrew's one hosted plugin check, run by `.github/workflows/plugin-review.yml`. The Windows job runs on every push to `main` that touches the plugin area, and on `workflow_dispatch` before a plugin release. The Mac job runs only on `workflow_dispatch`, because hosted Mac runners are paid. Both keep their job timeouts.

The checkout HEAD must match `GITHUB_SHA`. That tested source SHA travels in `observedIdentity.routeCommit` through staging, installation and each result. The app is that source, built with the version of the newest published release (GitHub's latest release, read once per run, as release.yml finds its predecessor; drafts and pre-releases don't count), as a release build stamps its tag's version. The public list hides a plugin from an app below its floor, so the list is checked as a current app sees it.

The run reads the public plugin list (`catalogue-v2.json`) once over HTTPS, downloads every archive the list has for this platform, and verifies them against what the list says. The list must carry exactly the plugins fixed for the platform in `expected-plugins.mjs` (Mac: Chrome, ElevenLabs, Google and WhatsApp; Windows: Chrome, ElevenLabs and WhatsApp); a missing or unexpected plugin fails the run by name. The packaged app is driven through Chrome and WhatsApp on both. The versions, authors and permissions the Review must show come from that read. The packaged app then reads the same public list itself. In it, each plugin is reviewed, cancelled with nothing installed, refused with stale consent, confirmed, running, restarted, configured (WhatsApp's Configure page shows it not linked) and removed. Native details, the package's binding to the built bundles and process closure stay required. Child output goes unchanged to stderr, so staging stdout can carry its control directory.

The Chrome review creates and enables a profile. It checks the profile and exact test data in its profile and download folders after restart, while the plugin is uninstalled and again after reinstall. A second live workspace joins the same service. Scripted agents in both workspaces call the installed Chrome package through their normal tool routes and return the enabled profile in their transcripts. The original workspace remains connected to the same service after the second quits.

The Windows job also runs the controlled main-app reload journey; see `RELOAD-PREVIEW.md`.

Validate a downloaded summary against the tested source SHA:

```sh
node scripts/gates/plugin-v2/verify-operation.mjs <source-sha> <summary.json>
```

Run the bounded source controls with:

```sh
node --test --test-concurrency=1 scripts/gates/plugin-v2/controls.test.mjs scripts/gates/plugin-v2/source-binding.test.mjs scripts/gates/plugin-v2/reload-controls.test.mjs scripts/gates/plugin-v2/native-dependency.test.mjs
```

## The plugin service after the app quits

Quitting the last app stops the idle plugin service at once; only a relaunch for an update keeps it up for its 600-second idle grace (`supervisor/entry.ts`). The journey proves the Quit half:

1. While the app runs it holds a lease, so a `stop-if-idle` request is refused (`{ stopping: false }`).
2. After the final quit the gate sends no stop request: the service must go by itself. Both quits in the journey wait for the app **process** to exit cleanly (code 0, no signal, no fallback signal), not for its output pipes to close (Node reports `exit` and `close` separately, and `close` also waits for pipes a child of the app may still hold). The app handle must still close afterwards (`cleanup.directClosed` is unchanged).
3. The service and the plugin servers it owns are gone within 60 s of the quit, measured at the end of the first empty process sample (a sample reads the process list at some moment inside its run, so an empty sample proves they were gone by its end, not by its start). The second empty sample only confirms they stayed gone; it is not part of the time. On hosted Windows each sample takes about 24 s, which is why the earlier receipts read 40 to 47 s while the census log showed no process was ever seen.

After a failed journey the gate asks the app to quit, then retries the stop request while a request may still start within 10 s of that point (each request is a child process with its own 30 s limit), and then waits for the app with the usual close wait. It never throws; the journey's own error is the one reported and any cleanup problem is printed as secondary.

`summary.service` records `heldWhileRunning`, `noLeaseAfterQuit`, `stoppedBy` (always the words "stopped by Quit, not by expiry": after Quit this gate sends no stop request, and its bound is far inside the 600 s expiry), the measured time and its bound, and the receipt refuses anything outside them. The two-empty-samples cleanup check afterwards is unchanged. The natural 600-second expiry is covered by the supervisor tests with a fake clock, not here. This journey makes no agent request, so "an agent's old route cannot do work" stays covered by `plugin-agent-last-lease.test.ts`.
