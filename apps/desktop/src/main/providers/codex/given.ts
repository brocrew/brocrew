import { CODEX_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/codex'
import { CODEX_TOOL_NAMING } from '@brobot2/runtime/codex'
import { qualifyWith } from '@brobot2/runtime'
import { sizesAdded } from '../../../shared/what-this-agent-was-given'
import { conventionFileIn, repositoryConventionChain } from '../repository-instructions'
import type { GivenPolicy } from '../given-policy'
import { launchSetting } from './launch-settings'
import { CODEX_INSTRUCTIONS_FILE, CODEX_OVERRIDE_FILE } from './layout.mjs'
import { CODEX_RESUMED_INVENTORY_SOURCE } from './kept-chatter'

const CONVENTION_FILES = [CODEX_OVERRIDE_FILE, CODEX_INSTRUCTIONS_FILE] as const

function filesCodexWouldRead(cwd: string): string[] {
  return repositoryConventionChain(cwd).flatMap(
    (dir) => conventionFileIn(dir, CONVENTION_FILES) ?? [],
  )
}

const CODEX_PROJECT_DOC_BUDGET = 32 * 1024

/** Why a Codex file the model may have got only part of, or none of, is not shown. */
const PAST_CODEX_BUDGET =
  'Codex reads at most 32 KiB of a folder’s AGENTS files in all, so the model may have got only part of this one, or none of it. The agent’s popup shows the file as its launch read it.'

export const given: GivenPolicy = {
  launchSettingKeys: () => CODEX_LAUNCH_SETTING_KEYS,
  nativeFiles: filesCodexWouldRead,
  toolNames: (server, names, published, externalServers) => {
    const declarations = names.map((name) => qualifyWith(CODEX_TOOL_NAMING, server, name))
    return {
      declarations,
      namesOnlyText: declarations.join('\n'),
      // Keep recorded legacy dynamic names as well as current MCP names.
      published:
        published?.filter(
          (name) => name.startsWith(`${server}__`) || name.startsWith(`mcp__${server}__`),
        ) ?? null,
      external: externalServers.map((server) => ({
        name: server,
        tools:
          published === null
            ? null
            : published.flatMap((name) => {
                const prefix = `mcp__${server}__`
                return name.startsWith(prefix) ? [name.slice(prefix.length)] : []
              }),
      })),
    }
  },
  toolWasSent: (name, disabled) =>
    !disabled.some((one) => one === name || name === `functions.${one}`),
  repositoryOrigin:
    'This folder’s own file, written by whoever works in it — a person or an agent; this app can’t tell which. Codex reads it itself.',
  deferral: () => ({
    kind: 'found-by-search',
    says: 'Codex finds these with its tool search: until then the model sees neither their names nor their descriptions.',
  }),
  externalDeferral: () => ({
    kind: 'found-by-search',
    says: 'Codex finds these with its tool search: until then the model sees neither their names nor their descriptions.',
  }),
  otherServers: (_published, _server, granted) => ({
    size: sizesAdded([]),
    why:
      granted.length === 0
        ? null
        : 'Codex finds other servers’ tools with its tool search, so none of them is in every request.',
  }),
  namespaceText: (declaredWith, count) => (count === 0 ? null : declaredWith),
  /** MCP refreshes on resume; legacy dynamic declarations retain their start's words. */
  declaredInstructions: (newest, before) => {
    let row = newest
    while (
      row?.event.type === 'tool_inventory' &&
      row.event.source === CODEX_RESUMED_INVENTORY_SOURCE &&
      row.event.naming.prefix !== 'mcp__'
    ) {
      row = before(row.ordinal)
    }
    return row?.event.type === 'tool_inventory' ? (row.event.declared?.instructions ?? null) : null
  },
  planningKey: 'collaboration-mode',
  launchSetting,
}

/** A budget attached to persisted native-read records, including records read across providers. */
export const recordedNativeRead = {
  matches: (kind: string) => kind === 'read-by-codex',
  mayBeCut: (bytes: number, truncated: boolean) => bytes > CODEX_PROJECT_DOC_BUDGET || truncated,
  why: PAST_CODEX_BUDGET,
}
