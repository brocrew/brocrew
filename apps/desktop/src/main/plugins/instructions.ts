import { PLUGIN_STATES, type PluginState } from '../../shared/plugin-settings'

/** Verified catalogue purpose plus the lifecycle/broker's current state; never tool names. */
export interface PluginInstructionEntry {
  readonly id: string
  /** Same display name as the Plugins page, when one exists. */
  readonly name?: string
  readonly description?: string
  readonly state: PluginState
  /** Configured access only. Broker health must never manufacture a grant or an off setting. */
  readonly tools: 'all agents' | 'none' | 'unknown'
  /** Absent only on legacy instruction producers. This is independent of configured access. */
  readonly toolHealth?: 'ready' | 'unavailable' | 'unknown'
  /** Fixed-vocabulary `stage: cause` behind unavailable health, when known. */
  readonly toolsCause?: string
  readonly service: string | null
}
export interface PluginInstructionSource {
  /** A synchronous reading of the controller's current verified catalogue and install state. */
  instructionCatalogue(): readonly PluginInstructionEntry[] | null
}
/** The same reading, where agents get no tools of the plugins that are `silent`. */
export const withoutToolsOf = (
  silent: () => readonly string[],
  source: PluginInstructionSource,
): PluginInstructionSource => ({
  instructionCatalogue() {
    const without = silent()
    const entries = source.instructionCatalogue()
    return (
      entries?.map((one) => (without.includes(one.id) ? { ...one, tools: 'none' } : one)) ?? null
    )
  },
})
export const PLUGINS_HEADING = 'Plugins'
const PLUGIN_SUGGESTION =
  'When an available plugin would help, suggest it; the person installs it in Settings → Plugins.'
const PLUGIN_TRUST =
  'Plugins run on the person’s computer with that computer user’s rights; they are not sandboxed.'

/**
 * For a conversation whose program runs on another machine than the person's plugins. Which tool
 * takes a file is each tool's own word, so the line names none.
 */
const PLUGINS_RUN_ELSEWHERE = [
  'Plugins run on the person’s computer, not on this one.',
  'When a plugin tool takes a file, give its path on this computer, whatever folder the tool names, and BroCrew copies it over for the call.',
  'Any other path a plugin tool takes is read on the person’s computer.',
  'When a tool’s answer names a file it saved, BroCrew copies the file here where it can, and the answer then gives its path here.',
].join(' ')

const line = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= maximum &&
  !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)

/** No controller means no section. Invalid readings do not invent availability. */
export function readPluginInstructions(
  controller: PluginInstructionSource | undefined,
): readonly PluginInstructionEntry[] | null {
  if (!controller) return null
  try {
    const entries = controller.instructionCatalogue()
    if (
      !Array.isArray(entries) ||
      entries.length > 200 ||
      !entries.every(
        (entry) =>
          entry &&
          typeof entry.id === 'string' &&
          /^[a-z][a-z0-9-]{0,63}$/.test(entry.id) &&
          (entry.name === undefined || line(entry.name, 128)) &&
          (entry.description === undefined || line(entry.description, 240)) &&
          PLUGIN_STATES.includes(entry.state) &&
          ['all agents', 'none', 'unknown'].includes(entry.tools) &&
          (entry.toolHealth === undefined ||
            ['ready', 'unavailable', 'unknown'].includes(entry.toolHealth)) &&
          (entry.toolsCause === undefined ||
            (typeof entry.toolsCause === 'string' &&
              /^[a-z][a-z0-9-]{0,63}(?:: [a-z][a-z0-9-]{0,63})?$/.test(entry.toolsCause))) &&
          (entry.service === null || line(entry.service, 128)) &&
          (entry.state !== 'Available' || (entry.tools === 'none' && entry.service === null)),
      ) ||
      new Set(entries.map((entry) => entry.id)).size !== entries.length
    )
      return null
    return entries.map((entry) => ({ ...entry }))
  } catch {
    return null
  }
}
export function pluginInstructionParagraphs(
  entries: readonly PluginInstructionEntry[],
  /** The conversation's program runs on another machine than the plugins. */
  elsewhere = false,
): readonly string[] {
  return [
    PLUGIN_SUGGESTION,
    PLUGIN_TRUST,
    ...(elsewhere ? [PLUGINS_RUN_ELSEWHERE] : []),
    ...entries.map((entry) => {
      const tools =
        entry.tools === 'none'
          ? 'none'
          : entry.toolHealth === 'unavailable'
            ? `unavailable${entry.toolsCause ? `: ${entry.toolsCause}` : ''}`
            : entry.toolHealth === 'unknown'
              ? 'unknown'
              : entry.tools
      const access = tools === 'unknown' ? '' : `; tools: ${tools}`
      const description = entry.description === undefined ? '' : ` ${entry.description}`
      return `${entry.name ?? entry.id} — ${entry.state}${access}; service: ${entry.service ?? 'none'}.${description}`
    }),
  ]
}
export function pluginInstructionSection(
  entries: readonly PluginInstructionEntry[] | null,
  elsewhere = false,
): string | null {
  return entries === null
    ? null
    : `## ${PLUGINS_HEADING}\n\n${pluginInstructionParagraphs(entries, elsewhere).join('\n\n')}`
}
