import { foldProfileName, isPathSegmentShape, PATH_SEGMENT_SHAPE_RULE } from './profile-name'

/**
 * 🔴 **One external MCP server a person registered, and who may reach it** (HO-040 §4.2, `HO-042`
 * §6).
 *
 * ## ⛔ Register once globally — and the SERVER says who it is for
 *
 * 🔴 **Per-identity grants are not the default** (`HO-048` §1). ⛔ **The PO's ruling:** *"I justified
 * per-identity grants with* this is the part that makes focused identities genuinely specialised*,
 * which is an argument about one agent that does not exist yet, applied to every agent that does."*
 * ⚠️ **A Kibana server under per-identity-by-default is three manual acts times every identity,
 * forever.**
 *
 * ⚑ **So *is this server everyone's?* is a property of the SERVER** —
 * {@link ExternalMcpServerReach}, one column, defaulting to `'everyone'` — **and the grant table is
 * the mechanism for the exception.** ⛔ *"Do not elaborate it"* (`HO-048` §1.1): a grant still
 * either has a row or it does not, with no nullable boolean and no role-derived default (standing
 * rule 10), and nobody has yet needed a restricted server.
 *
 * ## ⚠️ What this ruling does NOT change, because the next reader will assume otherwise
 *
 * ⛔ **It changes who gets OFFERED a tool. It changes nothing about what happens when one is CALLED**
 * (`HO-048` §1.2). ⚑ An available-to-all server is still governed by the permission a person answers
 * — on Claude every one of its tool calls reaches the guard hook and `canUseTool` and cards like any
 * other consequential action.
 *
 * ## ⛔ The URL is IMMUTABLE, and that is a constraint rather than a preference
 *
 * `HO-042` §6: ⛔ *"a mutable URL would let one global row silently retarget every identity that
 * already trusted it."* ⚑ **So changing an endpoint is remove-and-add**, which deletes every grant
 * by cascade and makes a person grant the new target deliberately. ⚠️ This module therefore offers
 * no edit and the wire carries no save verb — the absence is the rule.
 *
 * ## ⚠️ What this module is NOT
 *
 * The registry stores the HTTP or HTTPS address and the registration settings.
 * *"A registry row says what a person configured; it does not claim that the endpoint is
 * presently alive."* What actually connected is the child's own inventory, which `SessionTools.vue`
 * draws.
 *
 * ⚑ **A `src/shared` module holding no zod and no main-only import**, which is the rule
 * `capabilities.ts` is written under: the renderer may name a registry row without pulling a
 * validator it never runs or a provider adapter it must never bundle.
 */
/**
 * 🔴 **Who a registered server is for — one property of the SERVER, with two values** (`HO-048` §1).
 *
 * ⛔ **This is NOT `ExternalMcpReach` in `@brobot2/runtime`**, and the two are duals rather than
 * copies: that one is *the servers this launch may reach*, carried to an adapter; this one is *how
 * far one server reaches*, stored on its row. ⚠️ **Nor is it an availability**: the registry holds
 * no status, no tool list and no last-seen time, so a word that could be read as *is it up* would
 * be a claim this table refuses to make.
 *
 *  - `'everyone'` — ⚑ **the default, and the whole of `HO-048` §1.** *"A registration form that
 *    starts restricted and asks a person to open it up would reproduce today's cost with one extra
 *    click, which is not a fix. It starts open."*
 *  - `'restricted'` — ⛔ *this one is somebody's speciality*. A person chooses it when the resource
 *    is genuinely exclusive — a Chrome profile, a device — **and that is rare and deliberate**.
 *    {@link externalMcpGrantRowId}'s table is then the only thing that reaches it.
 */
export type ExternalMcpServerReach = 'everyone' | 'restricted'

/**
 * ⛔ **The vocabulary, closed in the READER because the column carries no CHECK.**
 *
 * ⚠️ **SQLite has no `ADD CONSTRAINT`**, so a CHECK on `external_mcp_server` — a table
 * `external_mcp_server_grant` already points at — would have forced drizzle's 12-step rebuild with a
 * `DROP TABLE` in it. ⛔ `0033`'s prose prices that; this function is what buys the guarantee
 * instead.
 *
 * 🔴 **Anything that is not literally `'everyone'` is `'restricted'`** — a typo, a hand-edited row,
 * a word a later build writes that this one predates, a value arriving as `unknown` from anywhere.
 * ⚠️ **A NULL is NOT among them and the column is why**: `0033` is `NOT NULL DEFAULT 'everyone'`,
 * and `a-server-the-workspace-has.test.ts` §4 drives an `UPDATE … SET reach = NULL` to prove the
 * database refuses one rather than claiming it here. ⚑ **The fold answers narrow for it anyway**,
 * because the argument is `unknown` and a reader that trusted one constraint to cover a second
 * question would hold two spellings of one rule. ⛔ **Narrowest and never the default**, which is
 * the rule `a-check-constraint-on-an-existing-sqlite-table-rebuilds-it` states for exactly this
 * trade: *"an unrecognised value must fold to the NARROWEST meaning, never to the default, or a
 * typo becomes a widening."*
 *
 * ⚠️ **The DEFAULT and this FOLD point in opposite directions, deliberately.** They answer different
 * questions: *what does a person who said nothing get* is the widest and is the ruling; *what does a
 * value this app cannot read mean* is the narrowest and is every other fold in this codebase.
 */
export function foldExternalMcpReach(said: unknown): ExternalMcpServerReach {
  return said === 'everyone' ? 'everyone' : 'restricted'
}

export interface ExternalMcpServerRow {
  /** `ems:<folded name>` — derived, like every other id in this schema. */
  readonly id: string
  /** ⛔ Folded, globally unique, and the namespace both providers publish this server's tools under. */
  readonly name: string
  /** ⛔ The endpoint, as typed and as validated. Immutable — see the module note. */
  readonly url: string
  /** When a person added it. Audit, and the order the list is drawn in. */
  readonly registeredAt: number
  /**
   * 🔴 **Who it is for** (`HO-048` §1) — see {@link ExternalMcpServerReach}.
   *
   * ⛔ **Always folded on the way out of the store**, so no reader of this row has to decide what an
   * unreadable column means. ⚠️ **Fixed at registration, like the URL**: there is no save verb on
   * this wire at all, and changing this is remove-and-add — which is the same act the immutable URL
   * already makes a person perform, and it cascades the grants away in the same breath.
   */
  readonly reach: ExternalMcpServerReach
}

/** `ems:<folded name>` — the registry row's derived id. */
export function externalMcpServerRowId(name: string): string {
  return `ems:${foldProfileName(name)}`
}

/**
 * `emg:<folded identity slug>:<folded server name>` — the grant row's derived id.
 *
 * ⚑ **Derived rather than generated**, which is this schema's rule everywhere: the domain key for a
 * grant is *identity + server*, and a surrogate would be a second name for that key, free to have
 * two values the moment two writers race. ⛔ `:` is outside {@link isPathSegment}'s alphabet, so no
 * name can spell a separator and collide.
 */
export function externalMcpGrantRowId(profileSlug: string, serverName: string): string {
  return `emg:${foldProfileName(profileSlug)}:${foldProfileName(serverName)}`
}

/**
 * ⛔ **How many servers one identity's grant may name on the wire.**
 *
 * ⚠️ **A boundary bound and not a product opinion**, exactly like `MAX_CAPABILITY_COUNT`: it exists
 * so a forged payload cannot hand the main process an unbounded list. The registry itself is not
 * bounded here — a person adding rows to their own app is not the threat this answers.
 */
export const MAX_EXTERNAL_MCP_GRANTS = 32

/**
 * 🔴 **The two characters a server name may not contain, and the measurement behind them.**
 *
 * ⛔ **`tool-inventory.ts`'s `splitQualified` splits at the FIRST `__`**, so a server called
 * `work__browser` is read as server `work` with a tool called `browser__…` — a row mis-grouped in
 * the one surface that tells a person what their agent can see. ⚠️ **That is an existing
 * representational defect, newly REACHABLE because a person may now choose a server name**, which
 * is why the refusal is here rather than a rewrite of the splitter.
 *
 * ⚑ **A compatibility policy and not a claim about the alphabet.** {@link isPathSegment} admits
 * `_`, and one underscore is fine; the measured incompatibility is exactly two of them adjacent.
 */
export const EXTERNAL_MCP_FORBIDDEN_IN_A_NAME = '__'

/** How to say the name rule, once, wherever a bad one has to be explained. */
export const EXTERNAL_MCP_NAME_RULE = `${PATH_SEGMENT_SHAPE_RULE}, and never two underscores together`

/**
 * 🔴 **Why a name is refused, as the sentence a person reads — or null when it is fine.**
 *
 * ⛔ **The reserved name arrives as an ARGUMENT and is never spelled here.** `AGENT_TOOL_SERVER`
 * owns the word `brobot` and it lives in `main/runtime/agent-tools.ts`, which this module may not
 * import; a copy would be a second authority on the one name that must never be taken. ⚠️ The door
 * passes it, and `an-external-server-and-the-names-it-may-not-take.test.ts` drives the real
 * constant through this function rather than a literal.
 *
 * ⚑ **It folds first and judges the FOLD**, because the fold is what the column holds and what the
 * `external_mcp_server_name_folded_ck` CHECK asserts — so a name this answers `null` for is a name
 * the database will accept.
 */
export function externalMcpNameRefusal(said: string, reservedServer: string): string | null {
  const name = foldProfileName(said.trim())
  if (name === '') return 'A server needs a name.'
  if (!isPathSegmentShape(name))
    return `“${said}” is not a usable server name — use ${EXTERNAL_MCP_NAME_RULE}.`
  if (name.includes(EXTERNAL_MCP_FORBIDDEN_IN_A_NAME)) {
    return (
      `“${said}” contains “${EXTERNAL_MCP_FORBIDDEN_IN_A_NAME}”, which is how both providers ` +
      `separate a server from its tools — a server named this way is read as a different server ` +
      `with a longer tool name. Use ${EXTERNAL_MCP_NAME_RULE}.`
    )
  }
  if (name === foldProfileName(reservedServer)) {
    return (
      `“${said}” is the name BroCrew publishes its own tools under, so it is reserved. ` +
      `Give this server another name.`
    )
  }
  return null
}

/** Validate the address shape required by the HTTP transport. */
export function externalMcpUrlRefusal(said: string): string | null {
  const raw = said.trim()
  if (raw === '') return 'A server needs a URL.'
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return `“${said}” is not a URL. Give the full address, for example http://127.0.0.1:8765/mcp.`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `“${said}” is not an http address. An MCP server is reached over http or https.`
  }
  return null
}

/** Bare-name comparisons used by the managed plugin broker. */
export function collidingToolNames(
  offered: readonly string[],
  ourToolNames: readonly string[],
): readonly string[] {
  const ours = new Set(ourToolNames.map((name) => foldProfileName(name)))
  return [...new Set(offered.filter((name) => ours.has(foldProfileName(name))))].sort()
}

/**
 * ⚑ **WHEN a grant lands** — the same promise `CapabilityField.whenItTakesEffect` makes for the
 * grants beside it, said once for the block that is not one of them.
 *
 * ⛔ **A running conversation does not move.** Claude fixes a query's `Options` for its life, so the
 * servers a session holds are the ones it was started or reopened with.
 */
export const EXTERNAL_MCP_TAKES_EFFECT =
  'A change here reaches the next conversation this identity starts, or the next time one is ' +
  'reopened. Nothing running moves.'

export const EXTERNAL_MCP_REMOVAL_MEANS = 'To change the address, remove and add the server again.'

export const EXTERNAL_MCP_EVERYONE = 'Available to every identity'

export const EXTERNAL_MCP_EVERYONE_MEANS = 'Yolo mode uses these tools without asking.'

export const EXTERNAL_MCP_NONE_YET = 'No external MCP servers yet.'

/**
 * 🔴 **The two things this register REFUSES to claim, said once on the page that draws it** (v2.10
 * §4).
 *
 * ## ⛔ Both halves are this module's own docblock, promoted to something a person reads
 *
 * ⚠️ **Neither clause is new and neither is the mock's.** *"A registry row says what a person
 * configured; it does not claim that the endpoint is presently alive"* is quoted at the head of
 * this file; *"what actually connected is the child's own inventory"* is the sentence beside it. ⛔
 * **v2.10 asked for exactly these two refusals** — *"no tool standing badge, health claim, tool
 * execution control or injection toggle"* and *"registration is deliberately distinct from a
 * conversation's reported tool inventory"* — ⚑ **and the product had already written both as
 * comments.** Rule 5: a safety sentence with no test is a comment, and a comment no person reads is
 * a refusal the surface does not make.
 *
 * ## ⚠️ Why the second clause names no destination
 *
 * ⛔ **v2.10's version ends *"Inspect that conversation's Tools tab"*, and this one does not.** A
 * pointer clause is a claim (`a-pointer-clause-is-a-claim`): the inventory this app actually has is
 * `SessionTools`, an overlay opened from inside one conversation, and a sentence on a workspace
 * page that names a tab would be describing navigation this app does not enforce. ⚑ **Saying WHERE
 * the answer lives — in the conversation — is true and survives the day that overlay is renamed.**
 */
export const EXTERNAL_MCP_REGISTER_IS_NOT_A_REPORT =
  'A registration says what you configured. It does not say the server is running, and it does not ' +
  'say which of its tools reached an agent — that is read from the conversation itself.'

/**
 * ⚑ **What the register IS, on the page whose whole subject it is.**
 *
 * The registry lives on this machine. It says *registered* rather than *available*, which is the
 * one distinction this projection must not blur:** *"registry presence is not a live/usable-session
 * claim."*
 */
export const EXTERNAL_MCP_REGISTER_IS =
  'Every MCP server you have registered on this machine. Registering one is a choice you made, not ' +
  'a report about what is running.'

/**
 * One server's address as a key, so two spellings of one address compare equal: every loopback
 * host as one, the default port filled in, and no fragment. As stored when it is not a URL.
 */
export function theAddressOf(url: string): string {
  try {
    const at = new URL(url.trim())
    const host =
      at.hostname === 'localhost' ||
      at.hostname === '[::1]' ||
      /^127\.\d+\.\d+\.\d+$/u.test(at.hostname)
        ? '127.0.0.1'
        : at.hostname
    const port = at.port !== '' ? at.port : at.protocol === 'https:' ? '443' : '80'
    return `${at.protocol}//${host}:${port}${at.pathname}${at.search}`
  } catch {
    return url
  }
}
