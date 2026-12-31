# Plugin tool broker core

`createPluginToolBroker` in `apps/desktop/src/main/plugins/tool-broker.ts` is one in-memory broker for one verified plugin installation and operational epoch. It performs no transport, filesystem, process, provider, supervisor or home operation. The owner must construct only one executing broker for that installation; this module does not establish global ownership.

## Authority and integration

The authenticated owner supplies immutable installation identity, the tools the running plugin lists, and a private server port. It retains `owner`, registers an already authenticated workspace, and mints an agent-incarnation capability. Every agent in every attached workspace receives the same discovery inventory; there is no per-agent tool allowlist. Granting the same live incarnation returns its existing handle. A revoked incarnation cannot be granted again under its old name.

Capabilities are opaque object identities in private WeakMaps, bound to workspace attachment, agent incarnation, installation and epoch. Labels, serialized copies, forged objects and handles from another broker grant nothing. The wire adapter (`plugin-provider-transport.md`) binds its own scoped capabilities to these local handles; this core creates no network token. It must never expose the owner surface through an agent endpoint. Revocation/detachment cancels that caller's running work. Invalidating the broker permanently denies its epoch; late success/proof never revives it.

Agent methods are `discover` and `call` only, with exact published qualified tool names. Resources/prompts are unsupported and absent.

Publication reuses `externalMcpNameRefusal` and `collidingToolNames` with host-supplied reserved/occupied inventories. Namespace is `plugin-<id>`; long catalogue IDs use a bounded readable prefix plus a SHA-256 suffix, then undergo the same collision checks. Both namespaces and qualified names are checked. Neither a bare tool name nor a caller-selected endpoint is authority.

## Resource boundary

The broker does not look at what a call may touch. It passes the arguments to the plugin as they came. The resources a manifest declares are what the person reads before an install or update; the choices a person makes on a plugin's page, such as which chats agents may read, are kept and enforced by that plugin on every call. The broker cannot sandbox curated Node code running with the person's rights.

## Running and stopping

Every admitted request starts at once, each on its own transport connection, so one slow or hung call never delays another caller in any workspace. The plugin orders its own work, for example per browser tab or profile. Limit: 64 in flight, counting running requests plus requests whose completion is unknown; beyond it a call is refused as busy. The broker keeps no timers: the transport owns call timeouts.

An abort, revocation, detachment or invalidation answers that caller immediately and requests cancellation once. The trusted transport supplies separate `result` and `quiescent` promises. Quiescence means that request and its streams have stopped, proved by the host/transport rather than asserted in a plugin payload. Normal completion requires both. A call that ends without proof (cancelled, failed, or with rejected proof) is retained as completion unknown and keeps counting toward the limit until it proves quiescence or its exact host exits; other calls keep running. A malformed execution contract makes the plugin unavailable and stops every running call. Late proof may clear a retained call, but cannot make an invalidated broker available again. The service replaces a broker that became unusable: when every call has ended it makes only the broker anew, otherwise it restarts the plugin's process first, at most three times in ten minutes. No process exit is inferred or implemented here.

A tool asking a person to act later must return a normal result and a genuine quiescence receipt; a waiting-status field by itself does not complete the call. No login/session wait is modelled by the core.

## Data and diagnostics

Inputs and results pass through unchanged, and the broker sets no size limit for them. A tool result that carries MCP's own error mark reaches the agent as the plugin sent it.

Errors have closed internal codes. A failed call's message names the tool and the code or cause, says whether the call may still be running, and ends with the plugin's or the transport's own error text when there is one. Audit events contain only fixed words, the tool's name, a call id and times; never arguments, results or credentials. An audit failure cannot change the request result. The port owns any downstream credential privately; no credential field exists on the broker API.

## Verification

`pnpm exec vitest run --project desktop apps/desktop/test/plugin-tool-broker.test.ts` exercises an inert fake server. No process, browser, provider, real token or filesystem state is involved. The fixtures cover reach, capability forgery/revocation/epoch boundaries, unchanged inputs and outputs, parallel calls that a hung call never delays, the in-flight cap, abort, result-versus-proof separation, and failed/late proof.

Host ownership, authentication probes, adapters, real server cancellation/exit receipts and UI/person admission are covered by the main plugins contract, not here.


Tool failures go to the calling process's log: `logs/brocrew.log` for the app or `service.log` in the plugin root for the separate service. Settings > General > Debug mode shows both paths. Each line records the host-owned plugin ID, a fixed failure-reason code and, when a plugin's tools could not be connected, the failing stage, cause, correlation ID and real error message. Both admission refusals and failures after dispatch are logged. Proof rejection and cancellation failure are distinct. Logging never changes execution or ownership. See [Logging](../logging.md) for detail and rotation settings.
