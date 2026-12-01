import type { AgentIdentities } from '../../src/shared/runtime-ipc'

export function agentRosterForWire(): AgentIdentities {
  return {
    identities: [
      {
        id: 'aid:pm',
        slug: 'pm',
        displayName: null,
        createdAt: 1_700_000_000_000,
        createdBy: null,
        provider: null,
        externalMcpServerIds: [],
      },
    ],
    foldersWithoutARow: [],
    use: [],
    defaultApprovalMode: 'ask',
    externalMcpServers: [],
  }
}

interface RosterBridgeAnswers {
  list: AgentIdentities
  loadFails: string | null
}

export function rosterSettingsBridge(read: () => RosterBridgeAnswers) {
  return {
    agentIdentities: async () => {
      const { list, loadFails } = read()
      if (loadFails !== null) throw new Error(loadFails)
      return list
    },
  }
}
