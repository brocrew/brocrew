import { mkdirSync, writeFileSync } from 'node:fs'
import { beforeEach } from 'vitest'
import { dirname, join } from 'node:path'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { NO_DISCOVERY } from '../../src/main/adopt/discover-sessions'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { fixtureProviderConfig } from './host-fixture'
import { hostsOverAScratchDatabase } from './hosts-over-a-scratch-database'

/** One Claude Code transcript line: a reply that names its model. */
export const aReply = (model: string): string =>
  `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, content: [] } })}\n`

/** A file at `path`, its folders made. */
export const aFile = (path: string, text: string): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** The moment each test's clock starts at. */
export const NOW = 1_800_000_000_000

/**
 * One scratch database per test, a workspace folder, the archive's lookup (the provider's id → the
 * file found for it) and a clock from {@link NOW}, all fresh in each test; profile homes under the
 * scratch folder, a host whose archive finds each transcript in that lookup, and conversations
 * this app started with no model on record. `store` is read when used, so a suite that replaces
 * its store builds the next host over the new one.
 */
export function olderTranscripts(prefix: string, store?: () => SessionStore) {
  let clock = NOW
  let workspace = ''
  let transcripts = new Map<string, string>()
  const tick = (): number => clock++
  const scratch = hostsOverAScratchDatabase(prefix, { now: () => tick() })
  const storeNow = store ?? (() => scratch.store)
  beforeEach(() => {
    workspace = scratch.folder(`${prefix}cwd-`)
    clock = NOW
    transcripts = new Map()
  })

  const homeOf = (provider: Provider, profileId: string): string =>
    join(scratch.dir, 'provider-homes', profileId, provider)

  const host = (): RuntimeHost =>
    scratch.host({
      store: storeNow(),
      discoverSessions: NO_DISCOVERY,
      nativeTranscriptPath: (_provider, _home, ref) => transcripts.get(ref.sessionId) ?? null,
      exportDirectory: () => join(scratch.dir, 'exports'),
      createRuntime: (provider: Provider) => new FakeRuntime(provider),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = homeOf(provider, profileId ?? 'default')
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider, profileId: string) => homeOf(provider, profileId),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(scratch.dir, sessionId, requested),
      newSessionId: () => `sess_older_${String(tick())}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })

  /**
   * A conversation this app started, in profile `pm`, with a provider id and NO model recorded —
   * neither set nor reported — and the archive finding `transcript` for it.
   */
  const aConversationThisAppStarted = (
    id: string,
    provider: Provider,
    transcript: string,
  ): string => {
    storeNow().create({ id, provider, cwd: workspace, approvalMode: 'ask', profileId: 'pm' })
    storeNow().append(
      id,
      0,
      {
        type: 'session',
        state: 'started',
        ref: { provider, sessionId: `p_${id}`, cwd: workspace, rotation: 0 },
      } as Parameters<SessionStore['append']>[2],
      tick(),
    )
    transcripts.set(`p_${id}`, transcript)
    return id
  }

  return {
    scratch,
    tick,
    workspace: () => workspace,
    transcripts: () => transcripts,
    homeOf,
    host,
    aConversationThisAppStarted,
  }
}
