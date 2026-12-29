import { computed, type ComputedRef } from 'vue'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import { onAServer, type ProviderConnection } from '@brobot2/shared'
import type { Provider, ProviderUsageReading } from '../../../shared/runtime-ipc'
import { drawnInTheTitleBar, TITLE_BAR_WINDOWS } from '../../../shared/usage-window'
import { agentTotals, type UsageTotals } from '../lib/agents-open'
import { currentUsageWarnings } from '../lib/current-usage-warnings'
import {
  atItsLimitSays,
  NO_USAGE_TO_SHOW,
  resetWords,
  UNCONFIRMED_USAGE,
  USAGE_NOT_READ,
  usageProviderName,
  type UsageProviderNames,
} from '../lib/usage-limit'
import { useMinuteClock } from './useMinuteClock'
import { isWorking, workingWords } from '../lib/who-is-idle'
import { useConnectionKinds } from './useConnectionKinds'
import { runsOnSignIn, takesAKey } from '../lib/connection-kinds'
import type { ConnectionView } from '../../../shared/connection-views'
import { useProviderUsage } from './useProviderUsage'
import { useKeptOnThePreviousAccount } from './useKeptOnThePreviousAccount'
import { useWhoCalledWhom, type RunningConversation } from './useWhoCalledWhom'

/**
 * Each connection that is set up or has agents running now: its windows, its agents and which of
 * them are working. The title bar draws a pill for each one with an agent running, and its panel a card for each. Providers are
 * iterated and never named (`provider-neutrality.test.ts`).
 *
 * The readings are the window's own (`useProviderUsage`), read on a notice and never polled; the
 * minute clock moves the ages and resets. Running agents use the rail's all-page state reading;
 * process memory keeps the conversation page's existing reading.
 */

const PROVIDERS = SUPPORTED_PROVIDERS

interface ConnectionWindow {
  readonly word: string
  readonly short: string
  readonly reading: ProviderUsageReading
}

export interface ConnectionUsage {
  /** `null` where a conversation recorded none. */
  readonly connectionId: string | null
  readonly key: string
  readonly provider: Provider
  readonly connectionName: string
  /** The known local sign-in kind, if any. */
  readonly kind: 'subscription' | 'API key' | null
  readonly onServer: boolean
  /** It has neither a sign-in nor a key, so no limits are ever read for it. */
  readonly unmetered: boolean
  /** The connection's own current limit, in words; null while none is stopping it. */
  readonly atItsLimit: string | null
  /** What stands in the windows' place where there is none to show. */
  readonly noWindows: string
  /** The windows the provider has reported, none for a key. */
  readonly windows: readonly ConnectionWindow[]
  /**
   * The window with the most used, among those whose window has not since reset where any says an
   * amount; null while no window says one.
   */
  readonly tightest: ConnectionWindow | null
  /** Every agent open on it. */
  readonly agents: readonly RunningConversation[]
  readonly working: readonly RunningConversation[]
  /** Those of them that their background work keeps on the account its login had before. */
  readonly onThePreviousAccount: ReadonlySet<string>
  /** All of it in words, for a hover and an accessible name. */
  readonly words: string
}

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
export function amountWords(reading: ProviderUsageReading, now: number): string | null {
  if (reading.usedPercent === null) return null
  const past = reading.resetsAt !== null && reading.resetsAt <= now
  return `${past ? 'was ' : ''}${String(Math.round(reading.usedPercent))}%`
}

/** "95% used"; "was 95%" once its window has reset; "unknown" when no amount was said. */
function usedWords(reading: ProviderUsageReading | null, now: number): string {
  const amount = reading === null ? null : amountWords(reading, now)
  if (amount === null) return 'unknown'
  return amount.startsWith('was ') ? amount : `${amount} used`
}

/** "3 still on the previous account", where a card or a button has no room for the whole line. */
export const stillOnThePreviousAccount = (count: number): string =>
  `${String(count)} still on the previous account`

export type { UsageTotals }

export function useConnectionUsage(
  names?: () => UsageProviderNames,
  connections: () => readonly ProviderConnection[] = () => [],
  /** A provider's set-up connections, as already read; none while that is unread. */
  setUp: (provider: Provider) => readonly Pick<ConnectionView, 'id' | 'kind'>[] = () => [],
) {
  const nameOf = (provider: Provider): string => usageProviderName(provider, names?.(), 'Provider')
  const usage = useProviderUsage()
  const kept = useKeptOnThePreviousAccount()
  const cast = useWhoCalledWhom()
  const kinds = useConnectionKinds()
  const minute = useMinuteClock()
  const clock = computed(() => Math.max(minute.value, Date.now()))

  const groups: ComputedRef<readonly ConnectionUsage[]> = computed(() => {
    const now = clock.value
    const running = cast.runningConversations.value
    // Until the running list is read, nothing is known of who works: no connection is listed.
    if (running === null) return []
    return PROVIDERS.flatMap((provider) => {
      const theirs = running.filter((row) => row.provider === provider)
      // A declared slot nobody set up has no card unless an agent runs on it, and neither has a
      // removed connection the set-up read still names: only a declared one counts as set up.
      const listed = setUp(provider)
      const idle = listed
        .map((row) => row.id)
        .filter((id) => connections().some((row) => row.id === id))
      return [...new Set([...idle, ...theirs.map((row) => row.connectionId ?? null)])]
        .sort((a, b) => (a ?? '').localeCompare(b ?? ''))
        .map((connectionId): ConnectionUsage => {
          const metadata = connections().find(
            (row) => row.provider === provider && row.id === connectionId,
          )
          const connectionName =
            connectionId === null ? 'unknown connection' : (metadata?.name ?? 'unnamed connection')
          const onServer = onAServer(metadata)
          // Its kind: the one the set-up list names, else the one it is the built-in of.
          const listedKind = listed.find((row) => row.id === connectionId)?.kind
          const offered =
            metadata === undefined || onServer
              ? undefined
              : kinds
                  .of(provider)
                  ?.find((one) =>
                    listedKind === undefined
                      ? one.connectionId === metadata.id
                      : one.id === listedKind,
                  )
          const signs = offered && runsOnSignIn(offered)
          // With neither a sign-in nor a key there are no limits to read.
          const unmetered = offered !== undefined && !signs && !takesAKey(offered)
          const kind = !offered || unmetered ? null : signs ? 'subscription' : 'API key'
          // A reading is lent only to the connection it names.
          const readings =
            connectionId === null
              ? []
              : (usage.value?.[provider] ?? [])
                  .filter((reading) => reading.connectionId === connectionId)
                  .map((reading) => ({ reading, window: reading.period }))
          const atItsLimit =
            currentUsageWarnings(
              readings.map(({ reading }) => reading),
              now,
            )
              .map((condition) => atItsLimitSays(condition, now))
              .find((words) => words !== null) ?? null
          const windows = TITLE_BAR_WINDOWS.flatMap(({ word, short }) => {
            const reading = readingIn(readings, word)
            return reading === null ? [] : [{ word, short, reading }]
          })
          const said = windows.filter((window) => window.reading.usedPercent !== null)
          const unreset = said.filter(
            ({ reading }) => reading.resetsAt === null || reading.resetsAt > now,
          )
          const tightest =
            [...(unreset.length > 0 ? unreset : said)].sort(
              (a, b) => b.reading.usedPercent! - a.reading.usedPercent!,
            )[0] ?? null
          const agents = theirs.filter((row) => (row.connectionId ?? null) === connectionId)
          const working = agents.filter((agent) => isWorking(agent.state))
          const onThePreviousAccount = new Set(
            kept.value?.find((one) => one.connectionId === connectionId)?.conversations,
          )
          const label = `${nameOf(provider)} · ${connectionName}`
          const saying =
            kind === 'API key' || unmetered
              ? [`${label}: ${NO_USAGE_TO_SHOW.toLowerCase()}`]
              : windows.length === 0
                ? [`${label} usage: unknown`]
                : windows.map(
                    ({ word, reading }) =>
                      `${label} ${word} usage: ${usedWords(reading, now)}${reading.unconfirmed === true ? ` (${UNCONFIRMED_USAGE})` : ''}; ${resetWords(reading.resetsAt, now) ?? 'reset time not said'}`,
                  )
          return {
            connectionId,
            key:
              connectionId !== null && connectionId === kinds.builtIn(provider, 'sign-in')
                ? provider
                : JSON.stringify([provider, connectionId]),
            provider,
            connectionName,
            kind,
            onServer,
            atItsLimit,
            unmetered,
            noWindows: kind === 'API key' || unmetered ? NO_USAGE_TO_SHOW : USAGE_NOT_READ,
            windows,
            tightest,
            agents,
            working,
            onThePreviousAccount,
            words: [
              `${label}: ${workingWords(working.length)}`,
              ...(onThePreviousAccount.size === 0
                ? []
                : [`${label}: ${stillOnThePreviousAccount(onThePreviousAccount.size)}`]),
              ...(atItsLimit === null ? [] : [`${label}: ${atItsLimit}`]),
              ...saying,
            ].join('. '),
          }
        })
    })
  })

  /** The rail supplies running membership on every page, independently of graph reads. */
  const totals = computed<UsageTotals>(() =>
    agentTotals(
      cast.runningConversations.value,
      cast.processMemory.value,
      cast.memoryUnmeasured.value,
    ),
  )

  const description = computed(() => {
    const { open, working, memory, unmeasured } = totals.value
    return [
      open === null || working === null
        ? 'Agents: not read yet'
        : `${workingWords(working)} of ${open} agents open`,
      `Their memory: ${unmeasured ?? memory ?? 'not read yet'}`,
      ...groups.value.map((group) => group.words),
    ].join('. ')
  })

  return { groups, totals, description, clock }
}
