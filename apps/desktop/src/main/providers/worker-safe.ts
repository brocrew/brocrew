/**
 * What the store and its reader workers may read from the provider adapters: plain values and
 * functions that load no runtime. The rest of the adapters is reached through `./index`.
 */
export {
  recordedScheduleReceipt,
  recordedScheduleReceiptProvider,
  storedToolsThatMakeOrCancel,
} from './claude/recorded-schedule-receipts'
export {
  CLAUDE_KEPT_CHATTER,
  CLAUDE_MESSAGE_SHAPES,
  CLAUDE_REPEATING_WARNINGS,
} from './claude/kept-chatter'
export {
  CODEX_KEPT_CHATTER,
  CODEX_MESSAGE_SHAPES,
  CODEX_REPEATING_WARNINGS,
  CODEX_RESUMED_INVENTORY_SOURCE,
} from './codex/kept-chatter'
export { pluginDirectories as CODEX_PLUGIN_DIRECTORIES } from './codex/layout.mjs'
export type { DesktopProviderValues } from './desktop-values'
