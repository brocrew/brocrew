import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import type {
  AgentIdentities,
  RuntimeBridge,
  ProviderCapabilityMap,
} from '../../src/shared/runtime-ipc'
import { scene } from '../capture'
import { aFictionalMcpServerRequest } from '../fixtures/mcp-server-request'

const CAPABILITY_FIXTURE = {
  claude: {
    externalMcpServers: {
      state: 'available',
      note: "Asks before each use, unless you've allowed that tool.",
    },
  },
  codex: {
    externalMcpServers: {
      state: 'available',
      note: "Asks before each use, unless you've allowed that tool or the server marks it as safe.",
    },
  },
} as unknown as ProviderCapabilityMap

const NOW = 1_790_000_000_000
const REGISTER: AgentIdentities = {
  identities: [],
  foldersWithoutARow: [],
  use: [],
  defaultApprovalMode: 'ask',
  externalMcpServers: [
    {
      id: 'ems:local-docs',
      name: 'local-docs',
      url: 'http://127.0.0.1:8765/mcp',
      reach: 'everyone',
      registeredAt: NOW - 172_800_000,
    },
    {
      id: 'ems:project-search',
      name: 'project-search',
      url: 'http://127.0.0.1:8770/projects/sample-site/search/mcp',
      reach: 'restricted',
      registeredAt: NOW - 3_600_000,
    },
  ],
}

scene('tools', async (stage) => {
  aFictionalMcpServerRequest()
  const store = createAgentStore({
    agentIdentities: async () => REGISTER,
  } as unknown as RuntimeBridge)
  await store.load()
  stage.mount(SettingsScreen, {
    tab: 'tools',
    store,
    capabilities: CAPABILITY_FIXTURE,
    warnings: null,
    clock: NOW,
    toolsNow: NOW,
  })
})
