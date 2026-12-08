import {
  startLocalMcpServer,
  type LocalServer,
} from '../../../../packages/runtime/test/helpers/local-mcp-server'
import type { ExternalMcpReach, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeProviderSessions } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { RuntimeHost } from '../helpers/test-host'
import { composeProfileBundle } from '../../src/main/runtime/factory-text'
import { publishProfileBundle } from '../../src/main/runtime/profile-bundle'
import { readSessionInstructions } from '../../src/main/runtime/instructions'
import type { RecordingSink } from './host-fixture'

/* ────────────────────────────────────────── a real local MCP server, for the length of a test */

const running: LocalServer[] = []

/** Starts a real local MCP server and keeps it for afterEach to close. */
export async function localMcpServer(tools: readonly string[]): Promise<LocalServer> {
  const one = await startLocalMcpServer(tools)
  running.push(one)
  return one
}

export async function closeLocalMcpServers(): Promise<void> {
  while (running.length > 0) await running.pop()?.close()
}

/** One launch, as the provider saw it. */
export interface Launched {
  kind: 'start' | 'resume'
  provider: Provider
  externalMcp: ExternalMcpReach | undefined
  /** ⛔ Whether the launch context carried the field AT ALL — absent and empty are different. */
  hasField: boolean
}

export class WatchingRuntime extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly launches: Launched[],
    sessions: FakeProviderSessions,
  ) {
    super(provider, { sessions })
  }
  private note(kind: 'start' | 'resume', options: StartOptions | ResumeOptions): void {
    this.launches.push({
      kind,
      provider: this.provider,
      externalMcp: options.externalMcp,
      hasField: 'externalMcp' in options,
    })
  }
  override async start(options: StartOptions): ReturnType<FakeRuntime['start']> {
    const handle = await super.start(options)
    this.note('start', options)
    return handle
  }
  override async resume(
    ref: SessionRef,
    options: ResumeOptions,
  ): ReturnType<FakeRuntime['resume']> {
    const handle = await super.resume(ref, options)
    this.note('resume', options)
    return handle
  }
}

/** The host's instruction reader, publishing the profile bundle as the app does. */
export const publishedInstructions: NonNullable<
  ConstructorParameters<typeof RuntimeHost>[0]['readInstructions']
> = (provider, cwd, providerHome, ctx) => {
  const bundle = publishProfileBundle(provider, providerHome, composeProfileBundle(ctx))
  const read = readSessionInstructions({ provider, cwd, providerHome, bundle })
  return { instructions: read.instructions, systemHint: undefined, memoryLoaded: null }
}

/** A person opening conversations in one window, and what the provider was launched with. */
export function personLaunches(
  current: () => { host: RuntimeHost; work: string; window: RecordingSink; launches: Launched[] },
) {
  const personOpens = async (profileId: string, provider: Provider = 'claude'): Promise<string> => {
    const { host, work, window } = current()
    const { sessionId } = await host.createSession(
      { provider, profileId, cwd: work, approvalMode: 'ask' },
      window,
    )
    return sessionId
  }
  const openAndClose = async (profileId: string, provider: Provider = 'claude'): Promise<void> => {
    const sessionId = await personOpens(profileId, provider)
    const { host, window } = current()
    await host.close(sessionId, window)
  }
  const lastLaunch = (): Launched => {
    const one = current().launches.at(-1)
    if (one === undefined) throw new Error('nothing was launched')
    return one
  }
  return { personOpens, openAndClose, lastLaunch }
}
