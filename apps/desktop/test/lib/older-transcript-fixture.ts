import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { NO_DISCOVERY } from '../../src/main/adopt/discover-sessions'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { fixtureProviderConfig } from './host-fixture'
import type { ScratchHosts } from './hosts-over-a-scratch-database'

/** One Claude Code transcript line: a reply that names its model. */
export const aReply = (model: string): string =>
  `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, content: [] } })}\n`

/** A file at `path`, its folders made. */
export const aFile = (path: string, text: string): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** What a suite owns and sets afresh in each test, read here at the moment it is used. */
interface OlderTranscriptSuite {
  readonly store: () => SessionStore
  readonly workspace: () => string
  /** The archive's lookup: the provider's id → the file found for it. */
  readonly transcripts: () => Map<string, string>
  readonly tick: () => number
}

/**
 * Profile homes under the scratch folder, a host whose archive finds each transcript in the
 * suite's map, and conversations this app started with no model on record.
 */
export function olderTranscriptsOver(scratch: ScratchHosts, suite: OlderTranscriptSuite) {
  const homeOf = (provider: Provider, profileId: string): string =>
    join(scratch.dir, 'provider-homes', profileId, provider)

  const host = (): RuntimeHost =>
    scratch.host({
      store: suite.store(),
      discoverSessions: NO_DISCOVERY,
      nativeTranscriptPath: (_provider, _home, ref) =>
        suite.transcripts().get(ref.sessionId) ?? null,
      exportDirectory: () => join(scratch.dir, 'exports'),
      createRuntime: (provider: Provider) => new FakeRuntime(provider),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = homeOf(provider, profileId ?? 'default')
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider, profileId: string) => homeOf(provider, profileId),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(scratch.dir, sessionId, requested),
      newSessionId: () => `sess_older_${String(suite.tick())}`,
      now: suite.tick,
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
    const workspace = suite.workspace()
    suite.store().create({ id, provider, cwd: workspace, approvalMode: 'ask', profileId: 'pm' })
    suite.store().append(
      id,
      0,
      {
        type: 'session',
        state: 'started',
        ref: { provider, sessionId: `p_${id}`, cwd: workspace, rotation: 0 },
      } as Parameters<SessionStore['append']>[2],
      suite.tick(),
    )
    suite.transcripts().set(`p_${id}`, transcript)
    return id
  }

  return { homeOf, host, aConversationThisAppStarted }
}
