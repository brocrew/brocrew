import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { withAgentLaunch } from '../../src/main/agent-launch'
import type { AgentFolderOps } from '../../src/main/prepare-agent'
import type { DoorOfTheHost } from '../../src/main/providers'
import { thisConversationSpans, type InstructionContext } from '../../src/main/runtime/factory-text'

/**
 * Starts one conversation after another over a launch door that writes no instructions of its own,
 * and gives what each start was told about itself, as the provider would read it.
 */
export async function startsAndWhatTheyWereTold(
  starts: number,
  one: {
    provider: Provider
    address: string
    work: string
    context: () => InstructionContext
    folders?: Partial<AgentFolderOps>
  },
): Promise<readonly string[]> {
  const seen: InstructionContext[] = []
  const folders: AgentFolderOps = {
    resolveCwd: () => one.work,
    readProviderConfig: () => {
      throw new Error('not read here')
    },
    ...one.folders,
    readInstructions: (_provider, _cwd, _home, asked) => {
      seen.push(asked)
      return { instructions: { sources: [] }, systemHint: undefined } as unknown as ReturnType<
        NonNullable<AgentFolderOps['readInstructions']>
      >
    },
  }
  const door = {
    recorded: () => [],
    launch: async () => ({ runtime: new FakeRuntime(one.provider), folder: '/home' }),
  } as unknown as DoorOfTheHost
  for (let start = 0; start < starts; start++)
    await withAgentLaunch(door, folders).launchAgent({
      provider: one.provider,
      connectionId: 'fictional',
      profileId: 'mira',
      address: one.address,
      folder: one.work,
      context: one.context,
      pack: undefined,
      isCurrent: () => true,
      inUseUntil: Promise.resolve(),
      owned: async (_what, run) => run(),
    })
  return seen.map((asked) => thisConversationSpans(asked, undefined, one.provider).text)
}
