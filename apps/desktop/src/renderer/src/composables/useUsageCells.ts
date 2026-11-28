import { computed, type ComputedRef } from 'vue'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import type { Provider, ProviderUsageReading } from '../../../shared/runtime-ipc'
import { drawnInTheTitleBar, TITLE_BAR_WINDOWS } from '../../../shared/usage-window'
import { agoWords, fullTime } from '../lib/clock'
import { NOT_MEASURED } from '../lib/agent-panel'
import { processMemoryWords } from '../lib/process-memory'
import {
  resetWords,
  UNCONFIRMED_USAGE,
  usageProviderName,
  type UsageProviderNames,
} from '../lib/usage-limit'
import { useMinuteClock } from './useMinuteClock'
import { useProviderUsage } from './useProviderUsage'
import { useWhoCalledWhom, type RunningConversation } from './useWhoCalledWhom'

/**
 * Each provider's usage, window by window, and the agents running now with their memory: the cells
 * the usage cards draw and the words the title bar's line is made of. Providers are iterated and
 * never named (`provider-neutrality.test.ts`).
 *
 * The readings are the window's own (`useProviderUsage`), read on a notice and never polled; the
 * minute clock moves the ages and resets. Running agents use the rail's all-page state reading;
 * process memory keeps the conversation page's existing reading.
 */

const PROVIDERS = SUPPORTED_PROVIDERS

export interface UsageCell {
  readonly key: string
  readonly label: string
  /** The provider and window a provider's cell is labelled with, drawn by `ProviderLabel`. */
  readonly provider?: Provider
  readonly window?: string
  /** `null` while there is no reading. */
  readonly age: string | null
  /** `null` while there is no reading. */
  readonly value: string | null
  /** The exact reset and when the reading arrived, or `null` while there is none. */
  readonly title: string | null
  /** Everything the cell says, for its accessible name. */
  readonly name: string
}

/** The two totals' cells, told apart from the usage cells. */
export const TOTALS: ReadonlySet<string> = new Set(['agents', 'memory'])

/** What not read yet is, in the title bar's line. */
const NOT_READ_MARK = '?'

/** The provider's reading for a window; one the provider named a bucket for is not the window. */
function readingIn(
  readings: readonly {
    readonly reading: ProviderUsageReading
    readonly window: ProviderUsageReading['period']
  }[],
  word: string,
): ProviderUsageReading | null {
  return (
    readings.find(
      ({ window }) => window !== undefined && window.word === word && drawnInTheTitleBar(window),
    )?.reading ?? null
  )
}

/** The amount a reading holds, or `null`; "was 95%" once its window has reset. */
function amountWords(reading: ProviderUsageReading, now: number): string | null {
  if (reading.usedPercent === null) return null
  const past = reading.resetsAt !== null && reading.resetsAt <= now
  return `${past ? 'was ' : ''}${String(Math.round(reading.usedPercent))}%`
}

/** "28% · resets in 3 h 12 min"; "was 95% · reset 2 days ago" once the window has reset. */
function valueWords(reading: ProviderUsageReading, now: number): string {
  const used = amountWords(reading, now) ?? 'Amount not said'
  return `${used} · ${resetWords(reading.resetsAt, now) ?? 'reset time not said'}${reading.unconfirmed === true ? ` · ${UNCONFIRMED_USAGE}` : ''}`
}

function titleWords(reading: ProviderUsageReading, now: number): string {
  const reset =
    reading.resetsAt === null
      ? 'Reset time not said'
      : `${reading.resetsAt > now ? 'Resets' : 'Reset'} ${fullTime(reading.resetsAt)}`
  return `${reset}\nRead ${fullTime(reading.at)}${reading.unconfirmed === true ? `\n${UNCONFIRMED_USAGE}` : ''}`
}

/** "95% used"; "was 95%" once its window has reset; "unknown" when no amount was said. */
function usedWords(reading: ProviderUsageReading | null, now: number): string {
  const amount = reading === null ? null : amountWords(reading, now)
  if (amount === null) return 'unknown'
  return amount.startsWith('was ') ? amount : `${amount} used`
}

export interface UsageCells {
  /** One cell per provider window, then the agents and their memory. */
  readonly cells: ComputedRef<readonly UsageCell[]>
  /** Provider usage, running and working totals, then process memory. */
  readonly line: ComputedRef<string>
  readonly description: ComputedRef<string>
}

export function useUsageCells(
  readiness: () => Readonly<Partial<Record<Provider, boolean | null>>> | null = () => null,
  names?: () => UsageProviderNames,
): UsageCells {
  const nameOf = (provider: Provider): string => usageProviderName(provider, names?.(), 'Provider')
  const usage = useProviderUsage()
  const cast = useWhoCalledWhom()
  const minute = useMinuteClock()

  /** Each provider's windows, as `[short, reading or null]`, in the order the cells draw them. */
  const windows = computed(() =>
    PROVIDERS.map((provider) => {
      const readings = (usage.value?.[provider] ?? []).map((reading) => ({
        reading,
        window: reading.period,
      }))
      return {
        provider,
        windows: TITLE_BAR_WINDOWS.flatMap(({ word, short }) => {
          const reading = readingIn(readings, word)
          if (reading === null) return []
          return [{ word, short, reading }]
        }),
      }
    }),
  )

  const usageCells = computed<UsageCell[]>(() => {
    // The minute clock is what moves the words; a reading newer than its last tick reads from now.
    const now = Math.max(minute.value, Date.now())
    return windows.value.flatMap(({ provider, windows: theirs }) =>
      theirs.map(({ word, short, reading }): UsageCell => {
        const label = `${nameOf(provider)} · ${short}`
        if (reading.usedPercent === null && reading.resetsAt === null) {
          return {
            key: `${provider}-${short}`,
            label,
            provider,
            window: short,
            age: null,
            value: null,
            title: null,
            name: `${nameOf(provider)} ${word} limit: not read yet`,
          }
        }
        const value = valueWords(reading, now)
        const title = titleWords(reading, now)
        return {
          key: `${provider}-${short}`,
          label,
          provider,
          window: short,
          age: `read ${agoWords(reading.at, now)}`,
          value,
          title,
          name: `${nameOf(provider)} ${word} limit: ${value}. ${title.replace(`\n${UNCONFIRMED_USAGE}`, '').replace('\n', '. ')}.`,
        }
      }),
    )
  })

  /** The rail supplies running membership on every page, independently of graph reads. */
  const running = computed(() => {
    const rows = cast.runningConversations.value
    if (rows === null) return null
    // Where main could measure no process, the memory says so as the agent cards do.
    const unmeasured = cast.memoryUnmeasured.value
    const bytes = rows.reduce(
      (sum, node) => sum + (cast.processMemory.value.get(node.sessionId) ?? 0),
      0,
    )
    return {
      rows,
      unmeasured,
      memory: unmeasured === null ? processMemoryWords(bytes) : NOT_MEASURED,
    }
  })

  const agentsNow = computed(() => {
    const rows = cast.runningConversations.value
    if (rows === null) return null
    const working = (row: RunningConversation): boolean =>
      row.state.is === 'active' || row.state.is === 'in-the-background'
    return {
      count: rows.length,
      working: rows.filter(working).length,
      providers: PROVIDERS.map((provider) => {
        const theirs = rows.filter((row) => row.provider === provider)
        return { provider, count: theirs.length, working: theirs.filter(working).length }
      }),
    }
  })
  const workingWords = (count: number): string =>
    count === 0 ? 'none working' : `${count} working`

  const totals = computed<UsageCell[]>(() => {
    const cell = (
      key: string,
      label: string,
      value: string | null,
      title: string | null,
      name: string,
    ): UsageCell => ({ key, label, age: null, value, title, name })
    const now = running.value
    const population = agentsNow.value
    const agents =
      population === null
        ? null
        : population.count === 0
          ? '0'
          : [
              ...population.providers.flatMap(({ provider, count, working }) => {
                return count === 0
                  ? []
                  : [`${nameOf(provider)} ${count} (${workingWords(working)})`]
              }),
            ].join('\n')
    return [
      cell(
        'agents',
        'Agents',
        agents,
        null,
        agents === null ? 'Agents running: not read yet' : `Agents running: ${agents}`,
      ),
      cell(
        'memory',
        'Memory',
        now?.memory ?? null,
        now?.unmeasured ?? null,
        now === null
          ? 'Their memory: not read yet'
          : `Their memory: ${now.unmeasured ?? now.memory}`,
      ),
    ]
  })

  const line = computed(() => {
    const now = Math.max(minute.value, Date.now())
    const population = agentsNow.value
    const agents =
      population === null
        ? `${NOT_READ_MARK} agents`
        : `${population.count} agents${population.count === 0 ? '' : ` · ${population.working} working`}`
    const providers = windows.value.flatMap(({ provider, windows: theirs }) => {
      const ready = readiness()?.[provider]
      if (ready === false) return [`${nameOf(provider)} · Needs setup`]
      if (ready === true && theirs.every(({ reading }) => reading === null))
        return [`${nameOf(provider)} · Ready · usage not read yet`]
      return theirs.map(({ short, reading }, index) => {
        const used = (reading === null ? null : amountWords(reading, now)) ?? NOT_READ_MARK
        return `${index === 0 ? `${nameOf(provider)}${ready === true ? ' · Ready' : ''} ` : ''}${short} ${used}`
      })
    })
    const memory = running.value
    return [...providers, agents, memory === null ? NOT_READ_MARK : memory.memory].join(' · ')
  })

  const description = computed(() => {
    const now = Math.max(minute.value, Date.now())
    return [
      ...PROVIDERS.flatMap((provider) => {
        const ready = readiness()?.[provider]
        return ready === true
          ? [`${nameOf(provider)} is ready`]
          : ready === false
            ? [`${nameOf(provider)} needs setup`]
            : []
      }),
      ...windows.value.flatMap(({ provider, windows: theirs }) =>
        theirs.map(
          ({ word, reading }) =>
            `${nameOf(provider)} ${word} usage: ${usedWords(reading, now)}${
              reading?.unconfirmed === true ? ` (${UNCONFIRMED_USAGE})` : ''
            }`,
        ),
      ),
      ...totals.value.map((cell) => cell.name),
    ].join('. ')
  })

  return { cells: computed(() => [...usageCells.value, ...totals.value]), line, description }
}
