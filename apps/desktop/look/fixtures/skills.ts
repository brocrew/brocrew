import type { AgentIdentities, RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { SkillsWindow } from '../../src/shared/skills-window'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'

export const SKILLS_CAST: AgentIdentities = {
  identities: [
    {
      id: 'aid:recipe-reviewer',
      slug: 'recipe-reviewer',
      displayName: 'Mira',
      createdAt: 1,
      createdBy: null,
      provider: 'codex',
      externalMcpServerIds: [],
    },
    {
      id: 'aid:recipe-writer',
      slug: 'recipe-writer',
      displayName: 'Theo',
      createdAt: 1,
      createdBy: null,
      provider: 'claude',
      externalMcpServerIds: [],
    },
  ],
  use: [],
  foldersWithoutARow: [],
  defaultApprovalMode: 'ask',
  externalMcpServers: [],
}
export function fictionalSkills() {
  function skill(name: string, personal = false) {
    const description = personal
      ? 'Check the ingredients before sharing a recipe.'
      : 'Ask when the recipe needs a decision.'
    const body = `---\nname: ${name}\ndescription: ${description}\n---\n\n# A fictional recipe\n\nCheck the flour, water and timing. Ask before changing a quantity.\n`
    return {
      id: `${personal ? 'person' : 'built-in'}/${name}`,
      name,
      description,
      builtIn: !personal,
      body,
      active: true,
    }
  }
  const state = {
    failRead: false,
    failSave: false,
    pendingList: null as Promise<void> | null,
  }
  const skills = new Map(
    [skill('ask-and-wait'), skill('recipe-check', true)].map((one) => [one.id, one]),
  )
  const bridge: SkillsWindow = async (input) => {
    const request = structuredClone(input)
    if (request.operation === 'shared-list') {
      if (state.pendingList) await state.pendingList
      if (state.failRead) throw new Error('fictional read failure')
      return {
        operation: 'shared-list',
        skills: [...skills.values()].map((one) => ({
          folder: one.name,
          name: one.name,
          description: one.description,
          body: one.body,
          builtIn: one.builtIn,
          enabled: one.active,
        })),
      }
    }
    if (request.operation === 'shared-toggle') {
      if (state.failSave) throw new Error('fictional save failure')
      for (const [id, skill] of skills)
        if (skill.name === request.folder && !skill.builtIn)
          skills.set(id, { ...skill, active: request.enabled })
      return { operation: 'shared-toggle' }
    }
    // This editor preview has no main-owned profile grant resolver.
    return { operation: 'refused', reason: 'source-unavailable' }
  }
  const store = createAgentStore({ agentIdentities: async () => SKILLS_CAST } as RuntimeBridge)
  return { state, bridge, store }
}
