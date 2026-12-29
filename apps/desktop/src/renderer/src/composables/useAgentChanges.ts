import type { AskedOfWindow, CHANGES, WindowDid } from '../../../shared/asked-of-window'
import { AGENT_DISPLAY_NAME_CHARS, agentName, type Provider } from '../../../shared/runtime-ipc'
import { sameName } from '../../../shared/same-name'
import { useClientApi } from '../client-provider/injection'
import { heldProviderName } from '../lib/held-provider-names'
import { readSharedSkills, turnSharedSkill } from '../lib/shared-skills'
import { agentCalled, did, not } from '../lib/window-did'
import { useAgentStore } from './useAgentStore'

type AgentChange = Omit<Extract<AskedOfWindow, { kind: keyof typeof CHANGES }>, 'kind'>

/** What the person's presses do on Team, in an agent's settings and under Skills. */
export function useAgentChanges() {
  const client = useClientApi()
  const store = useAgentStore()
  const known = () => store.identities.value?.identities ?? null

  /** The one agent called this, as the agents are now, or why there is none. */
  async function called(target: string) {
    await store.load()
    return store.loadError.value === null
      ? agentCalled(target, known())
      : not(`The agents could not be read: ${store.loadError.value}`)
  }

  async function rename({ target, name }: AgentChange): Promise<WindowDid> {
    if (name.length > AGENT_DISPLAY_NAME_CHARS)
      return not(`A name takes at most ${String(AGENT_DISPLAY_NAME_CHARS)} characters.`)
    const agent = await called(target)
    if ('done' in agent) return agent
    const refusal = await store.renameTo(agent.slug, name || null)
    if (refusal !== null) return not(refusal)
    return did(
      name
        ? `${agent.name} is now called ${name}.`
        : `${agent.name} has no name of its own any more, and is shown as ${agentName(agent.slug, known())}.`,
    )
  }

  async function chooseProvider({ target, provider }: AgentChange): Promise<WindowDid> {
    const agent = await called(target)
    if ('done' in agent) return agent
    const saved = known()?.find(({ slug }) => slug === agent.slug)?.provider ?? null
    const answer = await store.chooseProviderFor(agent.slug, provider || null)
    if (!answer.ok) return not(answer.reason)
    const nameOf = (one: Provider) => heldProviderName(one) ?? one
    const now =
      provider === ''
        ? `${agent.name} has no default provider saved any more.`
        : `${agent.name}’s default provider is now ${nameOf(provider)}.`
    return did(saved && saved !== provider ? `${now} It was ${nameOf(saved)}.` : now)
  }

  async function turn(target: string, on: boolean): Promise<WindowDid> {
    const skills = await readSharedSkills(client)
    const byFolder = skills.filter(({ folder }) => folder === target)
    const found = byFolder.length ? byFolder : skills.filter(({ name }) => sameName(name, target))
    const switched = found.filter(({ builtIn }) => !builtIn)
    const state = on ? 'on' : 'off'
    if (switched.length === 0) {
      if (found.length) return not(`${found[0]!.name} is built in, and is always on.`)
      const names = skills.filter(({ builtIn }) => !builtIn).map(({ name }) => name)
      return not(
        `There is no skill called ${target}. ${
          names.length ? `There are: ${names.join(', ')}.` : 'There are only the built-in ones.'
        }`,
      )
    }
    const [skill, ...more] = switched.filter(({ enabled }) => enabled !== on)
    if (skill === undefined) return did(`${switched[0]!.name} was ${state} already.`)
    if (more.length)
      return not(
        `Several skills are called ${target}: ${[skill, ...more].map(({ folder }) => folder).join(', ')}.`,
      )
    await turnSharedSkill(client, skill.folder, on)
    return did(`${skill.name} is ${state} for every agent.`)
  }

  return {
    'rename-agent': rename,
    'set-agent-provider': chooseProvider,
    'turn-skill-on': ({ target }: AgentChange) => turn(target, true),
    'turn-skill-off': ({ target }: AgentChange) => turn(target, false),
  }
}
