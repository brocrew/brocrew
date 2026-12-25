/**
 * What the store and its reader workers may read from the provider adapters: plain values and
 * functions that load no runtime. The rest of the adapters is reached through `./index`.
 */
export {
  recordedScheduleReceipt,
  recordedScheduleReceiptProvider,
  storedToolsThatMakeOrCancel,
} from './claude/recorded-schedule-receipts'
import {
  CLAUDE_KEPT_CHATTER,
  CLAUDE_MESSAGE_SHAPES,
  CLAUDE_REPEATING_WARNINGS,
} from './claude/kept-chatter'
import {
  CODEX_KEPT_CHATTER,
  CODEX_MESSAGE_SHAPES,
  CODEX_REPEATING_WARNINGS,
  CODEX_RESUMED_INVENTORY_SOURCE,
} from './codex/kept-chatter'
export { pluginDirectories as CODEX_PLUGIN_DIRECTORIES } from './codex/layout.mjs'
export type { DesktopProviderValues } from './desktop-values'
export {
  isAProfilesWork,
  isAProvidersHome,
  isProviderHistory,
  isProviderPluginData,
  isProviderPluginFolder,
  keepsAProvidersHome,
  mayHoldAProfilesWork,
  mayHoldProviderHistory,
  mayHoldProviderPlugins,
} from './workspace-layout.mjs'

import type { KeptChatter, KeptChatterTable, RepeatingWarning } from './kept-chatter-shape'
export type { KeptChatter } from './kept-chatter-shape'

/** Chatter this app writes for either provider. */
const APP_KEPT_CHATTER: KeptChatterTable = {
  'plugin/launch': { category: 'lifecycle', newest: 0 },
}

const BY_PROVIDER: Readonly<Record<string, KeptChatterTable>> = {
  claude: CLAUDE_KEPT_CHATTER,
  codex: CODEX_KEPT_CHATTER,
}

const own = (table: KeptChatterTable | undefined, key: string): KeptChatter | undefined =>
  table !== undefined && Object.hasOwn(table, key) ? table[key] : undefined

export function keptChatter(provider: string, category: string, label: string): KeptChatter | null {
  const table = Object.hasOwn(BY_PROVIDER, provider) ? BY_PROVIDER[provider] : undefined
  const rule = own(table, label) ?? own(APP_KEPT_CHATTER, label)
  return rule !== undefined && rule.category === category ? rule : null
}

const WARNINGS: readonly RepeatingWarning[] = [
  ...CLAUDE_REPEATING_WARNINGS,
  ...CODEX_REPEATING_WARNINGS,
]

/**
 * A warning that describes a passing state and repeats — usage close to its limit, still working,
 * reconnecting — of which history keeps only the newest per conversation. Null for any other
 * error, and for any fatal one, which history keeps.
 */
export function repeatingWarning(message: unknown, stall: boolean, fatal: boolean): string | null {
  if (fatal) return null
  // The stall watchdog is the runtime's own, provider-neutral notice.
  if (stall) return 'still working'
  if (typeof message !== 'string') return null
  return WARNINGS.find((warning) => warning.said(message))?.kind ?? null
}

const union = (...lists: readonly (readonly string[])[]): readonly string[] => [
  ...new Set(lists.flat()),
]

/** Every provider's raw message shapes as one union: an old row may not say which provider wrote it. */
export const MESSAGE_SHAPES = {
  roles: union(CODEX_MESSAGE_SHAPES.roles, CLAUDE_MESSAGE_SHAPES.roles),
  types: union(CODEX_MESSAGE_SHAPES.types, CLAUDE_MESSAGE_SHAPES.types),
  phases: union(CODEX_MESSAGE_SHAPES.phases, CLAUDE_MESSAGE_SHAPES.phases),
}

/** The tool-inventory sources that mean a resumed thread, of every provider. */
export const RESUMED_INVENTORY_SOURCES: readonly string[] = [CODEX_RESUMED_INVENTORY_SOURCE]
