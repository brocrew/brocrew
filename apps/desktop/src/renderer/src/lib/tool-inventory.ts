import type { DeclaredTool, ToolParameter } from '../../../shared/runtime-ipc'
import { qualify, splitQualified, toolWords } from '@brobot2/shared/tool-naming'
import { fullTime } from './clock'
import { counted } from '../../../shared/count-words'
import type { ToolRegistry } from './transcript-state-contracts'

export { qualify, splitQualified } from '@brobot2/shared/tool-naming'

/** The unqualified name of a call to one of this app's own tools; null for any other call. */
export function ownToolOf(set: ToolRegistry['set'], name: unknown): string | null {
  if (typeof name !== 'string' || set === null || set.declared === null) return null
  const split = splitQualified(set.naming, name)
  return split?.server === set.declared.server ? split.tool : null
}

/** What a running call is called: one of this app's own in words, any other by its name. */
export function runningCall(set: ToolRegistry['set'], name: string): string {
  const own = ownToolOf(set, name)
  return own === null ? name : toolWords(own)
}

/**
 * The standing of each row is computed here, not in a template, from BroBot's declaration
 * and the child's published inventory. A provider that publishes none (Codex) gives
 * `unconfirmable`, which must read differently from `offered` (declared, not listed).
 */

/** A copy whose nested arrays are its own, so no fold can change the event or another fold's set. */
export function copyInventory({
  naming,
  declared,
  published,
}: NonNullable<ToolRegistry['set']>): NonNullable<ToolRegistry['set']> {
  return {
    naming: { prefix: naming.prefix, separator: naming.separator },
    declared: declared && {
      server: declared.server,
      ...(declared.instructions === undefined ? {} : { instructions: declared.instructions }),
      tools: declared.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters.map((parameter) => ({ ...parameter })),
      })),
    },
    published: published && {
      tools: [...published.tools],
      servers: published.servers.map((server) => ({ ...server })),
    },
  }
}

export type Tone = 'ok' | 'bad' | 'wait' | 'off' | 'unknown'

const CONNECTION_WORDS: Readonly<
  Record<string, { label: string; tone: Tone; connected: boolean }>
> = {
  ready: { label: 'connected', tone: 'ok', connected: true },
  failed: { label: 'failed', tone: 'bad', connected: false },
  'sign-in': { label: 'needs sign-in', tone: 'bad', connected: false },
  connecting: { label: 'connecting', tone: 'wait', connected: false },
  disabled: { label: 'disabled', tone: 'off', connected: false },
}

/** A missing or unrecognised connectionKind shows the raw status word, counted as not connected. */
export function statusWord(
  status: string,
  connectionKind?: string,
): { label: string; tone: Tone; connected: boolean } {
  return (
    (connectionKind === undefined || !Object.hasOwn(CONNECTION_WORDS, connectionKind)
      ? undefined
      : CONNECTION_WORDS[connectionKind]) ?? { label: status, tone: 'unknown', connected: false }
  )
}

/**
 * confirmed: declared and listed by the child. offered: declared, the provider publishes,
 * the child did not list it. unconfirmable: declared, the provider publishes no inventory.
 */
export type ToolStanding = 'confirmed' | 'offered' | 'unconfirmable'

interface ToolRow {
  readonly name: string
  /** The name the model calls, qualified with the inventory's naming. */
  readonly qualified: string
  readonly description: string
  readonly parameters: readonly ToolParameter[]
  readonly standing: ToolStanding
}

/** One MCP server the child named that BroBot did not declare. */
interface ForeignServer {
  readonly name: string
  readonly status: string
  readonly connectionKind?: string
  /** Its tools, by qualified name only — nothing publishes a description for them. */
  readonly tools: readonly string[]
}

interface OwnServer {
  readonly name: string
  /** `null` when no status row names this server. It does not mean disconnected. */
  readonly status: string | null
  readonly connectionKind?: string
  readonly instructions?: string
  readonly tools: readonly ToolRow[]
}

export interface InventoryReading {
  /**
   * Which of {@link ToolRegistry}'s three states this is.
   *
   *  - `untold` — no adapter has said anything. Draw the sentence, draw no list.
   *  - `unpublished` — the provider publishes no inventory. BroBot's declaration only.
   *  - `published` — the child stated its own inventory; the join is real.
   */
  readonly kind: 'untold' | 'unpublished' | 'published'
  readonly provenance: string | null
  /**
   * Epoch ms the host stamped on the event that carried this inventory. `null` when there is
   * none or the fold had no clock; draw nothing then, not a zero.
   */
  readonly at: number | null
  readonly own: OwnServer | null
  readonly foreign: readonly ForeignServer[]
  /** Names only: the published inventory carries no descriptions. */
  readonly builtins: readonly string[]
  /**
   * Names the child listed under BroBot's own server that the declaration does not carry.
   * They have no standing because there is no declaration to join.
   */
  readonly unclaimed: readonly string[]
  /** How many rows the last frame named and did not carry. Non-zero ⇒ this list understates. */
  readonly dropped: number
}

/** Reopen, not attach: only a reopen rebuilds the session's toolset. */
export const TOOLS_ARE_AS_OF_A_STATEMENT = 'Reopen the conversation to refresh.'

/**
 * Checks the formatted value: fullTime returns '' for non-finite or out-of-range input,
 * which would otherwise leave a bare 'Last reported '.
 */
export function inventoryAsOf(reading: InventoryReading): string | null {
  if (reading.at === null) return null
  const when = fullTime(reading.at)
  return when === '' ? null : `Last reported ${when}`
}

export function readInventory(registry: ToolRegistry): InventoryReading {
  const set = registry.set
  if (set === null) {
    return {
      kind: 'untold',
      provenance: null,
      at: registry.at,
      own: null,
      foreign: [],
      builtins: [],
      unclaimed: [],
      dropped: registry.dropped,
    }
  }

  const published = set.published
  const declared = set.declared

  const grouped = new Map<string, string[]>()
  const builtins: string[] = []
  for (const name of published?.tools ?? []) {
    const split = splitQualified(set.naming, name)
    if (split === null) {
      builtins.push(name)
      continue
    }
    const under = grouped.get(split.server) ?? []
    under.push(name)
    grouped.set(split.server, under)
  }

  const listedUnderOurs = new Set(declared === null ? [] : (grouped.get(declared.server) ?? []))

  const declaredQualified = new Set(
    declared === null
      ? []
      : declared.tools.map((tool) => qualify(set.naming, declared.server, tool.name)),
  )
  const unclaimed = [...listedUnderOurs].filter((name) => !declaredQualified.has(name))

  const ownPublished = published?.servers.find((server) => server.name === declared?.server)
  const own: OwnServer | null =
    declared === null
      ? null
      : {
          name: declared.server,
          ...(ownPublished?.connectionKind === undefined
            ? {}
            : { connectionKind: ownPublished.connectionKind }),
          status: ownPublished?.status ?? null,
          ...(declared.instructions === undefined ? {} : { instructions: declared.instructions }),
          tools: declared.tools.map((tool: DeclaredTool) => {
            const qualified = qualify(set.naming, declared.server, tool.name)
            return {
              name: tool.name,
              qualified,
              description: tool.description,
              parameters: tool.parameters,
              standing:
                published === null
                  ? ('unconfirmable' as const)
                  : listedUnderOurs.has(qualified)
                    ? ('confirmed' as const)
                    : ('offered' as const),
            }
          }),
        }

  // Union of status rows and servers with listed tools: either can appear without the other.
  const foreignNames = new Set<string>()
  for (const server of published?.servers ?? []) foreignNames.add(server.name)
  for (const server of grouped.keys()) foreignNames.add(server)
  if (declared !== null) foreignNames.delete(declared.server)

  const foreign: ForeignServer[] = [...foreignNames].sort().map((name) => {
    const server = published?.servers.find((server) => server.name === name)
    return {
      name,
      status: server?.status ?? '',
      ...(server?.connectionKind === undefined ? {} : { connectionKind: server.connectionKind }),
      tools: grouped.get(name) ?? [],
    }
  })

  return {
    kind: published === null ? 'unpublished' : 'published',
    provenance:
      published === null
        ? // The provider doesn't report what the model was given, so receipt is unconfirmed.
          'Offered at last start; receipt unconfirmed. Other tools may exist.'
        : 'Tool list reported by this conversation.',
    at: registry.at,
    own,
    foreign,
    builtins,
    unclaimed,
    dropped: registry.dropped,
  }
}

/** Counts the whole inventory, not the filtered view; SessionTools shows the filtered count. */
export function inventorySummary(reading: InventoryReading): string {
  if (reading.kind === 'untold') return 'not reported yet'
  const ours = reading.own?.tools.length ?? 0
  const confirmed = reading.own?.tools.filter((tool) => tool.standing === 'confirmed').length ?? 0
  const foreign = reading.foreign.reduce((total, server) => total + server.tools.length, 0)
  const head =
    reading.kind === 'unpublished'
      ? `${ours} declared by BroCrew, none confirmed by the provider`
      : `${confirmed} of ${ours} BroCrew tools confirmed`
  const rest: string[] = []
  if (foreign > 0) rest.push(`${foreign} from ${counted(reading.foreign.length, 'other server')}`)
  if (reading.builtins.length > 0) rest.push(`${reading.builtins.length} built-in`)
  // Says "does not carry" because the declaration can be capped at MAX_DECLARED_TOOLS.
  if (reading.unclaimed.length > 0)
    rest.push(
      `${reading.unclaimed.length} the agent named that BroCrew’s declaration does not carry`,
    )
  return [head, ...rest].join(' · ')
}

/**
 * Only `brobot` rows carry a standing, description and parameters. `unclaimed` is separate
 * so it is never shown as declared.
 */
export type EntrySource = 'brobot' | 'unclaimed' | 'server' | 'builtin'

export interface CatalogEntry {
  /** The model-visible name; catalogue() drops duplicates so it is unique. */
  readonly key: string
  readonly name: string
  /** BroBot's own unqualified name, for our tools; for everything else there is only the one name. */
  readonly bare: string
  readonly source: EntrySource
  /** The MCP server that qualifies it, or `null` for a provider built-in. */
  readonly server: string | null
  /** `null` when no status was reported (and for built-ins). It does not mean disconnected. */
  readonly serverStatus: string | null
  readonly connectionKind?: string
  /** BroBot's own sentence, or `null` when nobody publishes one. */
  readonly description: string | null
  /** `[]`: declared with no arguments. `null`: no argument list exists for this row. */
  readonly parameters: readonly ToolParameter[] | null
  /** `null` for anything BroBot did not declare — see {@link EntrySource}. */
  readonly standing: ToolStanding | null
}

export function catalogue(reading: InventoryReading): readonly CatalogEntry[] {
  const rows: CatalogEntry[] = []
  // Nothing upstream dedupes the published name list, and a repeated key breaks Vue's :key.
  const seen = new Set<string>()
  /** One display row: BroBot's own declared `tool` gives it its names, words and standing. */
  const push = (
    name: string,
    source: EntrySource,
    from: Pick<OwnServer, 'name' | 'status' | 'connectionKind'> | null,
    tool?: ToolRow,
  ): void => {
    const key = tool?.qualified ?? name
    if (seen.has(key)) return
    seen.add(key)
    rows.push({
      key,
      name: key,
      bare: tool?.name ?? name,
      source,
      server: from?.name ?? null,
      // An empty status word (wire or readInventory's fallback) becomes null on every row.
      serverStatus: from === null || from.status === '' ? null : from.status,
      ...(from?.connectionKind === undefined ? {} : { connectionKind: from.connectionKind }),
      description: tool?.description ?? null,
      parameters: tool?.parameters ?? null,
      standing: tool?.standing ?? null,
    })
  }
  const own = reading.own
  if (own !== null) {
    for (const tool of own.tools) push(tool.qualified, 'brobot', own, tool)
    for (const name of reading.unclaimed) push(name, 'unclaimed', own)
  }
  for (const server of reading.foreign) {
    for (const name of server.tools) push(name, 'server', server)
  }
  for (const name of reading.builtins) push(name, 'builtin', null)
  return rows
}

/**
 * Must match the standings readInventory mints per kind;
 * the-tool-catalogue-and-its-as-of-moment.test.ts checks they agree.
 */
export function standingChoices(kind: InventoryReading['kind']): readonly ToolStanding[] {
  switch (kind) {
    case 'untold':
      return []
    case 'unpublished':
      return ['unconfirmable']
    case 'published':
      return ['confirmed', 'offered']
  }
}

/** `'all'` turns the standing filter off. */
export interface CatalogFilter {
  readonly query: string
  readonly standing: ToolStanding | 'all'
}

/**
 * Matches name (which includes the server) and description only. A standing filter hides
 * rows that have no standing.
 */
export function filterCatalogue(
  entries: readonly CatalogEntry[],
  filter: CatalogFilter,
): readonly CatalogEntry[] {
  const needle = filter.query.trim().toLowerCase()
  return entries.filter((entry) => {
    if (filter.standing !== 'all' && entry.standing !== filter.standing) return false
    if (needle === '') return true
    return (
      entry.name.toLowerCase().includes(needle) ||
      (entry.description !== null && entry.description.toLowerCase().includes(needle))
    )
  })
}
