import type { AgentRuntime } from '@brobot2/runtime'
import type { AgentToLaunch, LaunchedAgent } from '../../src/main/agent-launch'

/** What a door answers for an agent whose folders are on a machine the host cannot read. */
export function anAgentElsewhere(
  agent: AgentToLaunch,
  runtime: AgentRuntime,
  home: string,
): LaunchedAgent {
  const cwd = agent.folder
  return {
    runtime,
    providerHome: home,
    cwd,
    loginRenewed: false,
    renewal: undefined,
    instructions: {
      instructions: {
        injected: [],
        agentMemory: [],
        provider: [],
        refused: [],
        note: 'read where the program runs',
        recallsReported: false,
        writesReported: true,
        composed: 'Work carefully.',
      },
      systemHint: 'Work carefully.',
      context: agent.context(),
    },
    builtInSkills: undefined,
    folderOptions: { providerHome: home },
    afterStart: () => ({
      config: { home, homeEnv: 'ELSEWHERE', model: 'm', authNote: null, files: [] },
      memoryNotes: { dir: null, names: new Set() },
    }),
    readSavedMethods: () => undefined,
    folderIsGone: () => false,
  }
}
