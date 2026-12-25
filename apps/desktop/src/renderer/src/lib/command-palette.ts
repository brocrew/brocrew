import { heldProviderName } from './held-provider-names'
import type { ConversationSearchHit } from '../../../shared/work-search'
import type { Provider, ProviderCommandSet } from '../../../shared/runtime-ipc'
import { allProviderNames, type ProviderNameLookup } from './provider-name-list'
import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import { conversationTitle } from './conversation-list'
import type { AgentFacets } from './agent-state'
import type { ConversationRowView } from './conversation-row'

/** What All conversations holds, said by the rail row and the palette alike. */
export function allConversationsHolds(nameOf?: ProviderNameLookup): string {
  return `Includes chats from ${allProviderNames(nameOf)} on this computer.`
}

/**
 * Draw order for bands whose best rows score the same. Provider commands come last so a long
 * catalogue never pushes conversations down on an empty query; a search can still rank them first.
 */
export const PALETTE_GROUPS = ['this', 'conversations', 'go', 'agent'] as const

export type PaletteGroup = (typeof PALETTE_GROUPS)[number]

/** The `agent` entry is used only when there is no agent; see groupLabel. */
export const GROUP_LABEL: Record<PaletteGroup, string> = {
  this: 'This conversation',
  conversations: 'Conversations',
  go: 'Go to',
  agent: "The agent's own commands",
}

/** Names the provider on the agent band, so its commands read as the provider's. */
export function groupLabel(group: PaletteGroup, agent: PaletteAgent | null): string {
  if (group !== 'agent' || agent === null) return GROUP_LABEL[group]
  return `${heldProviderName(agent.provider) ?? 'The provider'}'s own commands`
}

/** Data, not a closure: the palette runs `export` itself and hands the rest to the rail. */
export type PaletteAction =
  | { readonly kind: 'select'; readonly sessionId: string }
  | { readonly kind: 'read-conversation'; readonly sessionId: string }
  /** Must stay a subset of SideRail's `go` emit; fromPalette passes it straight through. */
  | {
      readonly kind: 'go'
      readonly place: 'waiting' | 'away' | 'sessions' | 'tools' | 'team' | 'providers'
    }
  /** The rail's `newConversation`. */
  | { readonly kind: 'new' }
  /** `ClientSessionApi.exportSession` — the only verb here that is not a rail emit. */
  | {
      readonly kind: 'export'
      readonly sessionId: string
      readonly exportKind: 'native' | 'bundle'
    }

/** Actions the palette hands to the rail; it performs `export` itself. */
export type PaletteNavigation = Exclude<PaletteAction, { kind: 'export' }>

/** `set: null` (not told yet) and an empty `commands` list (none) are drawn differently. */
export interface PaletteAgent {
  readonly provider: Provider
  /** `null` when the provider's commands are not known yet. */
  readonly set: ProviderCommandSet | null
  /** Commands the provider sent that `set` leaves out; agentNote reports the count. */
  readonly dropped: number
}

export interface PaletteCommand {
  /** Stable, and used as the `<li>`'s DOM id so `aria-activedescendant` can name it. */
  readonly id: string
  readonly title: string
  /** `null` draws no second line. */
  readonly detail: string | null
  readonly recorded?: ConversationSearchHit['metadata']
  /** A conversation, which the palette draws with the shared conversation row. */
  readonly row?: ConversationRowView
  readonly group: PaletteGroup
  /** Searched by score but not displayed. */
  readonly keywords: readonly string[]
  readonly action: PaletteAction | null
}

/** The shape of one of `SideRail`'s own rows — see {@link buildCommands}. */
export interface PaletteOpenRow {
  readonly sessionId: string
  /** Provider id, or `null` when not known. */
  readonly provider: string | null
  /** The rail's own label, passed in rather than re-derived here. */
  readonly label: string
  /** The rail's `named`; when set, it gives the row's title and the label goes beside it. */
  readonly named: WorkThatNamesIt | null
  /** The working folder, kept so search still finds it. */
  readonly place: string | null
  /** The rail row's status word. */
  readonly word: string
  /** The server it runs on, by its connection's name; absent on this computer. */
  readonly server?: string
  /** The conversation's opening line, or `null` when not known. */
  readonly opening: string | null
  /** The rail row's plate, when the rail has one. */
  readonly facets?: AgentFacets
  /** A BroBot conversation, whose saved title the rail draws after its address. */
  readonly brobot?: boolean
  /** Its address and saved title, as the listing carried them. */
  readonly initialIdentity?: ConversationIdentity | null
}

export interface PaletteInput {
  /** SideRail's own rows, not a fresh read of the store. */
  readonly conversations: readonly PaletteOpenRow[]
  /** The conversation on screen, or `null`; the `this` band needs one. */
  readonly activeId: string | null
  /** `null`: no agent to describe. `agent.set === null`: commands not known yet. */
  readonly agent: PaletteAgent | null
  readonly providerName?: ProviderNameLookup
  /** Each conversation's title as the rail draws it: its saved title once read. */
  readonly titleOf?: (row: PaletteOpenRow) => string
}

/** Every row the palette can offer, in band order, using the rail's own rows. */
export function buildCommands(input: PaletteInput): PaletteCommand[] {
  const commands: PaletteCommand[] = []
  const titleOf = input.titleOf ?? ((row) => conversationTitle(row.label, row.named))

  const active = input.activeId
  if (active !== null) {
    const row = input.conversations.find((candidate) => candidate.sessionId === active)
    if (row) {
      const called = titleOf(row)
      commands.push({
        id: 'this-export-native',
        title: 'Export this conversation — provider file',
        detail: `${called} · the provider's own file, byte for byte`,
        group: 'this',
        keywords: [active, row.provider ?? '', 'save', 'download', 'native'],
        action: { kind: 'export', sessionId: active, exportKind: 'native' },
      })
      commands.push({
        id: 'this-export-bundle',
        title: 'Export this conversation — bundle',
        detail: `${called} · the provider frames and our ledger in one file`,
        group: 'this',
        keywords: [active, row.provider ?? '', 'save', 'download', 'brobot-session'],
        action: { kind: 'export', sessionId: active, exportKind: 'bundle' },
      })
    }
  }

  for (const row of input.conversations) {
    const id = row.sessionId
    const facts =
      row.opening ??
      [
        row.server ??
          (row.provider ? (input.providerName?.(row.provider as Provider) ?? null) : null),
        row.word,
        row.place,
      ]
        .filter((part) => part !== null && part !== '')
        .join(' · ')
    commands.push({
      id: `open-${id}`,
      title: titleOf(row),
      detail: row.named === null ? facts : `${row.label} · ${facts}`,
      group: 'conversations',
      keywords: [
        id,
        row.provider ?? '',
        row.word,
        // Searchable even when the detail shows the opening line instead.
        row.place ?? '',
        row.server ?? '',
        'jump',
        'switch',
        'go',
        'open',
      ],
      action: { kind: 'select', sessionId: id },
      row: {
        id,
        facets: row.facets ?? null,
        plateLabel: row.label,
        head: 'plain',
        title: titleOf(row),
        status: {
          profile: row.named === null ? null : row.label,
          provider: row.provider as Provider | null,
          server: row.server,
          word: row.word,
          place: row.opening ?? row.place,
        },
      },
    })
  }

  commands.push({
    id: 'go-new',
    title: 'New conversation',
    detail: 'The surface a conversation starts on',
    group: 'go',
    keywords: ['start', 'launch', 'begin', 'cmd n'],
    action: { kind: 'new' },
  })
  commands.push({
    id: 'go-sessions',
    title: 'All conversations',
    detail: allConversationsHolds(input.providerName),
    group: 'go',
    keywords: ['sessions', 'library', 'search', 'history', 'archive', 'find', 'export', 'import'],
    action: { kind: 'go', place: 'sessions' },
  })
  commands.push({
    id: 'go-waiting',
    title: 'Waiting on you',
    detail: 'Everything still waiting for you',
    group: 'go',
    keywords: ['waiting', 'needs', 'attention', 'queue', 'permission', 'question', 'settle', 'owe'],
    action: { kind: 'go', place: 'waiting' },
  })
  commands.push({
    id: 'go-away',
    title: 'Recent activity',
    detail: 'What changed in the chosen window, read from the ledger',
    group: 'go',
    keywords: [
      'while you were away',
      'digest',
      'away',
      'changed',
      'overnight',
      'catch up',
      'catchup',
      'since',
      'window',
    ],
    action: { kind: 'go', place: 'away' },
  })
  commands.push({
    id: 'go-tools',
    title: 'Tools',
    detail: 'The external MCP servers registered on this machine',
    group: 'go',
    keywords: ['mcp', 'server', 'servers', 'external', 'registry', 'register', 'add server'],
    action: { kind: 'go', place: 'tools' },
  })
  commands.push({
    id: 'go-team',
    title: 'Team',
    detail: 'Every agent on this machine, run or not',
    group: 'go',
    keywords: ['agent', 'agents', 'identity', 'identities', 'roster', 'team', 'people', 'who'],
    action: { kind: 'go', place: 'team' },
  })
  commands.push({
    id: 'go-providers',
    title: 'Providers',
    detail: 'Readiness, sign-in, API keys, usage and models',
    group: 'go',
    keywords: [
      'provider',
      'login',
      'sign in',
      'api key',
      'key',
      'usage',
      'limit',
      'models',
      'version',
      'settings',
    ],
    action: { kind: 'go', place: 'providers' },
  })
  for (const command of input.agent?.set?.commands ?? []) {
    const prefix = input.agent?.set?.prefix ?? ''
    commands.push({
      // Prefixed so a provider's command name cannot collide with a built-in row id (the DOM id).
      id: `agent-${command.name}`,
      title: `${prefix}${command.name}`,
      detail: commandDetail(command.description, command.argumentHint),
      group: 'agent',
      // The bare name and aliases are keywords, so a search without the prefix finds the row.
      keywords: [command.name, ...(command.aliases ?? []), 'command', 'skill', 'agent'],
      action: null,
    })
  }

  return commands
}

/** Collapses whitespace: some descriptions span several lines and the row shows one. */
export function commandDetail(description?: string, argumentHint?: string): string | null {
  const said = (description ?? '').replace(/\s+/g, ' ').trim()
  const takes = (argumentHint ?? '').replace(/\s+/g, ' ').trim()
  const line = [said, takes && `takes ${takes}`].filter(Boolean).join(' · ')
  return line === '' ? null : line
}

/** A type guard, so callers can read `action` without a null check. */
export function runnable(
  command: PaletteCommand,
): command is PaletteCommand & { readonly action: PaletteAction } {
  return command.action !== null
}

/** Keyword matches score lowest: they are not drawn, so they should not outrank visible matches. */
export function score(command: PaletteCommand, needle: string): number {
  const query = needle.trim().toLowerCase()
  if (query === '') return 1
  const title = command.title.toLowerCase()
  if (title === query) return 5
  if (title.startsWith(query)) return 4
  if (title.includes(query)) return 3
  if ((command.detail ?? '').toLowerCase().includes(query)) return 2
  if (command.keywords.some((word) => word.toLowerCase().includes(query))) return 1
  return 0
}

export function matches(command: PaletteCommand, needle: string): boolean {
  return score(command, needle) > 0
}

export function filterCommands(
  commands: readonly PaletteCommand[],
  needle: string,
): PaletteCommand[] {
  return commands
    .map((command, at) => ({ command, at, rank: score(command, needle) }))
    .filter((row) => row.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.at - b.at)
    .map((row) => row.command)
}

export function inGroup(
  commands: readonly PaletteCommand[],
  group: PaletteGroup,
): PaletteCommand[] {
  return commands.filter((command) => command.group === group)
}

export interface PaletteBand {
  readonly group: PaletteGroup
  readonly rows: readonly PaletteCommand[]
}

/**
 * Bands ordered by their best row, so the best match is drawn first; ties keep PALETTE_GROUPS
 * order.
 */
export function bandedResults(commands: readonly PaletteCommand[], needle: string): PaletteBand[] {
  return PALETTE_GROUPS.map((group) => ({
    group,
    rows: filterCommands(inGroup(commands, group), needle),
  }))
    .filter((band) => band.rows.length > 0)
    .sort((a, b) => score(b.rows[0]!, needle) - score(a.rows[0]!, needle))
}

export function searchedNote(counts: {
  /** How many conversations were searched. */
  conversations: number
  /** Whether the list's reads have answered. */
  looked: boolean
  /** What the list's read said when it failed, or `null`. */
  failed?: string | null
}): string {
  const searched = `${counts.conversations.toLocaleString('en')} ${counts.conversations === 1 ? 'conversation' : 'conversations'}`
  return counts.failed && !counts.looked ? `${searched} · some not searched` : searched
}

export function agentNote(agent: PaletteAgent | null | undefined): string | null {
  // Treats a missing `agent` like `null`, as buildCommands' `input.agent?.` does.
  if (!agent) return null
  const name = heldProviderName(agent.provider)
  const named = name ?? 'the provider'
  const Named = name ?? 'The provider'
  if (agent.set === null) {
    return `${Named}’s commands aren’t known yet.`
  }
  const { commands, prefix } = agent.set
  if (commands.length === 0) {
    return `${Named} has no commands here.`
  }
  const short = agent.dropped > 0 ? ` · ${agent.dropped} not listed` : ''
  const many = commands.length === 1 ? 'command' : 'commands'
  return `${commands.length} ${named} ${many} · type ${prefix}${short}`
}

export function noMatchHeading(query: string): string {
  return `Nothing matches “${query.trim()}”`
}

/** Does not offer to carry the query: the `go` action takes only a place. */
export const NO_MATCH_BODY = 'Searches this list. Use All conversations for a broader search.'

/** Where a search miss sends the person. */
export const NO_MATCH_ESCAPE: PaletteNavigation = { kind: 'go', place: 'sessions' }

/** Sending from here would need a second copy of the composer's send rules. */
export const SEND_CHORD_REFUSED = 'Press Esc, then send.'
