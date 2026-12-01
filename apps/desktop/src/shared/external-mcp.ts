import { foldProfileName, isPathSegmentShape, PATH_SEGMENT_SHAPE_RULE } from './profile-name'

/**
 * Audience recorded at registration. Older rows may say `restricted`. Launches use the entire
 * registry for named identities and the provider still handles tool permissions.
 *
 * A registry entry records a configured endpoint. The session's tool inventory shows what
 * connected. To change an endpoint, remove and add the server again.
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
  /** Audience stored at registration, folded when the row is read. */
  readonly reach: ExternalMcpServerReach
}

/** `ems:<folded name>` — the registry row's derived id. */
export function externalMcpServerRowId(name: string): string {
  return `ems:${foldProfileName(name)}`
}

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

/** A launch or reopen reads the current registry. */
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
