# Plugin review

BroCrew's one hosted plugin check, run by `.github/workflows/plugin-review.yml`. It replaced the private-only `plugin-windows-gate.yml`, which is retired and counts nowhere. The Windows job runs on every push to `main` that touches the plugin area, and on `workflow_dispatch` before a plugin release. The Mac job runs only on `workflow_dispatch`, because hosted Mac runners are paid. Both keep their job timeouts.

The checkout HEAD must match `GITHUB_SHA`. That tested source SHA travels in `observedIdentity.routeCommit` through staging, installation and each result. The app is that source, built with its own `apps/desktop/package.json` version.

The run reads the public plugin lists (`catalogue.json` and `catalogue-v2.json`) once over HTTPS, downloads this platform's Chrome and WhatsApp archives, and verifies them against what the list says. The versions, authors and permissions the Review must show come from that read. The packaged app then reads the same public lists itself. In it, each plugin is reviewed, cancelled with nothing installed, refused with stale consent, confirmed, running, restarted, configured (WhatsApp's Configure page shows it not linked) and removed. Native details, the package's binding to the built bundles and process closure stay required. Child output goes unchanged to stderr, so staging stdout can carry its control directory.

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

The plugin service stays up for a 600-second idle grace after the last app quits, so the next launch can rejoin it (`supervisor/entry.ts`). The journey proves that contract instead of waiting for the expiry:

1. While the app runs it holds a lease, so a `stop-if-idle` request is refused (`{ stopping: false }`).
2. Right after the final quit no lease remains, so the same request is accepted (`{ stopping: true }`) within 10 s. The request is repeated while the app is still shutting down. Both quits in the journey wait for the app **process** to exit cleanly (code 0, no signal, no fallback signal), not for its output pipes to close. In the card 955 and later Plugin Review Windows runs the journey failed at its first quit with a `Gate deadline` and `closed: false`, before any plugin was configured or removed; that shows the app handle's `close` event did not arrive, not whether the process had exited. The likely cause is that the surviving plugin service holds the output pipes the gate gave the app (a hypothesis, not yet shown on a Windows lane): Node reports `exit` and `close` separately, and `close` also waits for the pipes. Waiting for `exit` is sound either way. The service is asked to stop first at the final quit, and the app handle must still close afterwards (`cleanup.directClosed` is unchanged).
3. The service and the plugin servers it owns are gone within 60 s of the quit, measured at the end of the first empty process sample (a sample reads the process list at some moment inside its run, so an empty sample proves they were gone by its end, not by its start). The second empty sample only confirms they stayed gone; it is not part of the time. On hosted Windows each sample takes about 24 s, which is why the earlier receipts read 40 to 47 s while the census log showed no process was ever seen.

After a failed journey the gate asks the app to quit, then retries the stop request while a request may still start within 10 s of that point (each request is a child process with its own 30 s limit), and then waits for the app with the usual close wait. It never throws; the journey's own error is the one reported and any cleanup problem is printed as secondary.

`summary.service` records `heldWhileRunning`, `noLeaseAfterQuit`, `stoppedBy` (always the words "stopped on request, not by expiry": this gate never waits for or tests the 600 s expiry), the two measured times and both bounds, and the receipt refuses anything outside them. The two-empty-samples cleanup check afterwards is unchanged. The natural 600-second expiry is covered by the supervisor tests with a fake clock, not here. This journey makes no agent request, so "an agent's old route cannot do work" stays covered by `plugin-agent-last-lease.test.ts`.
