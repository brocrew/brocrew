# Global plugin supervisor

One plugin service, the owner, runs for each plugin root. It holds the exclusive SQLite lock
there for its whole life. Workspaces do not open the lock or change the global plugin state.
The owner publishes a small record with a fresh epoch and listens on a private Unix socket, or on
a named pipe on Windows. Every command uses a fresh connection, repeats the owner's challenge and
epoch, and is checked against a strict schema; messages are plain JSON lines of at most 16 KiB.
Nothing is signed. The boundary is the operating-system user: it does not isolate curated code
from that user.

`PluginWorkspaceLease.attach` reuses an accepting incumbent without calling the supplied
launcher. Wire-major mismatch or disjoint minor ranges are refused; the highest shared
minor and feature intersection are selected. An idle service that lacks a feature this app
requires is asked to stop and is replaced; a busy one is kept. There are at most 64
leases, one per workspace. An app keeps one generation for its attempts until one is
admitted. When it asks again before it ever held or renewed its registration, its answer
was lost, and the owner hands that registration back; another generation is still refused.
A request's deadline first reads any reply that arrived while the app was stalled past it,
and a request is never sent once its deadline has passed. An app that holds a connection open
stays registered until that connection closes. Without one, renewal runs every 15 seconds and
expires after 60 seconds on the owner's monotonic clock; it requires the exact lease, host
generation, workspace, owner epoch and next counter. An expired lease cannot renew; the app has
to attach again.

When the last app quits, the owner starts to drain at once. When the last registration ends any
other way, it waits ten minutes for an app to come back first. The change from accepting to
draining is written before any await, and new arrivals cannot reopen it. Lease authority is
removed before the injected revocation callback runs; the broker must call `owner.valid()` at
dispatch. Drain awaits revocation, child stop, actual direct-child exit and positive
descendant-exit evidence. A deadline is failure, never proof. Only then does the owner close IPC,
publish stopped and release the lock. An unproved exit or failed revocation marks it blocked.
Every child's stop and witnesses settle independently: a synchronous throw or asynchronous
rejection cannot skip the others. A stop error (including ESRCH) grants no exit credit;
only the actual exit witness and a positive descendant proof can establish cleanup.
The Node-host join is `createSupervisedPluginHost(owner, host)`. Its trusted controller calls
`start(spec)` only after a workspace lease exists. Registration through `owner.startChild`
precedes the asynchronous host start. It returns the exact run identity and private ready
capabilities; those never enter the lease protocol. A readiness failure stops the registered
run, without forgetting ownership. `ownedPluginNodeProcess` derives both exit and descendant
proofs from that same handle's `exited` result. Only literal `exited:true` passes; unknown,
rejected or pending proofs, other runs' receipts and successful stop commands grant no credit.

A service that was killed, or that ended blocked, leaves a record that is not `stopped`. The next
owner takes the free lock and first proves every earlier run stopped, from the receipts in
`host/runs`: it ends what is left of the recorded process groups, or of the job object on Windows.
If one cannot be proven, the start is refused as `cleanup-pending`. A missing record beside an
existing lock goes through the same check.

The trusted process host supplies `OwnedPluginChild` (not a workspace RPC). An asynchronous
launch uses `owner.startChild(factory)`, reserving the drain barrier before its first await;
drain waits pending starts as well as already tracked children. A rejected start is unproved
cleanup and blocks replacement. `owner.adopt()` is only for synchronous spawn and immediate
registration with no intervening await. The host owns descendant tracking and must not
resolve exit evidence from a timeout.
Process groups, and job objects on Windows, cover the processes a plugin starts; they do not claim
to find descendants that deliberately escaped.

## App lifetime and delivery boundary

`index.ts` constructs a nonblocking attachment, starts it after workspace recovery admits
startup with proven workspace ownership, and releases it after session shutdown, including
failed startup. Unknown workspace ownership never attaches. Hidden starts
require an explicit scratch global root (`--plugin-global-root`), with no live-root fallback.
Normal starts choose `<appData>/@brobot2/plugins`, outside the workspace. The plugin root and its
control folder are created private (0700); folders that exist already keep their permissions.
Storage refuses links, workspace-contained roots and a folder that changes while it is held.
It works only on the main thread. A socket path may take at most 100 bytes; on macOS a longer one
moves to the user's cache folder.

`createPluginSupervisorLauncher` prepares the app-supplied Node and a self-contained entry
under private content-addressed global directories. The entry is verified before reuse; of the
Node program only the size is checked again. Only these durable paths execute; no app-bundle
entry, system Node or PATH lookup is a fallback. Build/packaging prepares the entry
automatically. `index.ts` supplies this launcher to the existing nonblocking attachment and still
only attaches, starts and quits. The detached entry survives the launching workspace; it proves
all child exits before it releases ownership and exits itself.

The standalone bundle substitutes Node 24's built-in `node:sqlite` for `better-sqlite3` at
build time only. The shared fence API and process-wide holder remain unchanged. Both backends
use SQLite's ordinary file format, rollback/DELETE journal, zero busy timeout and an exclusive
transaction; WAL is never enabled. The bundled Node 24.22.0 opens SQLite without a flag.
`plugin-owner-lock-backends-exclude-each-other.test.ts` checks mutual exclusion in both
directions against the Electron-side backend, with the supervisor side in its own process.

The app supplies a repo-list lifecycle plan to the launcher. Its admitted catalogue digest
and bounded catalogue/source paths live in the private launch descriptor; they never come
from lease IPC or package metadata. The entry independently checks the catalogue digest and
package, waits for a lease, and uses the same in-process `createSupervisedPluginHost` seam.
It writes only credential-free run identities for reconciliation. Endpoint capabilities stay
in the entry.
No manual setup is required from the person. Any unavailable runtime, entry or host leaves ordinary agents and the app running.
