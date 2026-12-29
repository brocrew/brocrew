import { beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { AgentIdentity, Provider } from '../../src/shared/runtime-ipc'
import { fictionalSkills, SKILLS_CAST } from '../../look/fixtures/skills'
import SkillsSection from '../../src/renderer/src/components/SkillsSection.vue'
import { askedScreen, change, refused, withDoors } from './asked-screen.fixture'
import { mount } from './harness'
import { throughTheClient } from './through-the-client'

const SLUG = 'recipe-reviewer'

let rows: readonly AgentIdentity[]
let skills: ReturnType<typeof fictionalSkills>
let read: () => Promise<typeof SKILLS_CAST>
/** Saves it as main does, and answers the row, or null where there is none. */
const save = (slug: string, over: Partial<AgentIdentity>) => {
  rows = rows.map((row) => (row.slug === slug ? { ...row, ...over } : row))
  return rows.find((row) => row.slug === slug) ?? null
}
const listed = async () => ({
  ...SKILLS_CAST,
  identities: rows,
  use: rows.map(({ slug, provider }) => ({
    slug,
    conversations: 0,
    thisAppMintsIt: false,
    isLaunching: false,
    isStarting: false,
    runsOn: { provider, from: 'saved' as const },
  })),
})
const doors = {
  agentIdentities: vi.fn(() => read()),
  setAgentDisplayName: vi.fn(async (said: { profileId: string; displayName: string | null }) =>
    save(said.profileId, { displayName: said.displayName }),
  ),
  setAgentProvider: vi.fn(async (said: { profileId: string; provider: Provider | null }) =>
    save(said.profileId, { provider: said.provider }),
  ),
  removeAgent: vi.fn(),
  skills: vi.fn(),
}

withDoors(doors)
beforeEach(() => {
  rows = SKILLS_CAST.identities
  read = listed as typeof read
  skills = fictionalSkills()
  doors.skills.mockImplementation(skills.bridge)
  doors.removeAgent.mockImplementation(async ({ profileId }: { profileId: string }) => {
    rows = rows.filter(({ slug }) => slug !== profileId)
    return { ok: true }
  })
})

it('renames an agent, and Team shows the new name at once', async () => {
  const m = await askedScreen()
  m.q('rail-team').click()
  await expect.poll(() => m.q(`team-name-${SLUG}`).textContent).toBe('Mira')
  await expect(change('rename-agent', { target: 'mira', name: 'Fern' })).resolves.toEqual({
    done: true,
    says: 'Mira is now called Fern.',
  })
  await nextTick()
  expect(m.q(`team-name-${SLUG}`).textContent).toBe('Fern')
  await expect(change('rename-agent', { target: 'Fern' })).resolves.toMatchObject({ done: true })
  expect(doors.setAgentDisplayName.mock.calls).toEqual([
    [{ profileId: SLUG, displayName: 'Fern' }],
    [{ profileId: SLUG, displayName: null }],
  ])
})

it('changes nothing for a name no agent has, or a list it could not read', async () => {
  await askedScreen()
  for (const kind of ['rename-agent', 'remove-agent', 'set-agent-provider'] as const)
    await expect(change(kind, { target: 'Orchard' })).resolves.toEqual({
      done: false,
      says: 'There is no agent called Orchard.',
    })
  read = () => Promise.reject(new Error('a fictional reason'))
  await expect(change('remove-agent', { target: 'Mira' })).resolves.toEqual(
    refused('a fictional reason'),
  )
  for (const door of [doors.setAgentDisplayName, doors.removeAgent, doors.setAgentProvider])
    expect(door).not.toHaveBeenCalled()
})

it('passes on why an agent stays', async () => {
  await askedScreen()
  doors.removeAgent.mockResolvedValue({
    ok: false,
    rail: 'it-is-still-held',
    held: ['conversations'],
  })
  await expect(change('remove-agent', { target: 'Mira' })).resolves.toEqual({
    done: false,
    says: 'Mira cannot be removed yet: conversations have run as it, and their record names it.',
  })
})

it('removes an agent, and says so also where the list could not be read again', async () => {
  await askedScreen()
  await expect(change('remove-agent', { target: 'Mira' })).resolves.toEqual({
    done: true,
    says: 'Mira is removed from the team.',
  })
  doors.removeAgent.mockImplementation(async () => {
    read = () => Promise.reject(new Error('a fictional reason'))
    return { ok: true }
  })
  await expect(change('remove-agent', { target: 'Theo' })).resolves.toEqual({
    done: true,
    says: 'Theo removed. Reopen Team to refresh.',
  })
})

it('sets the default provider of an agent, or takes that choice away', async () => {
  await askedScreen()
  await expect(
    change('set-agent-provider', { target: 'Mira', provider: 'claude' }),
  ).resolves.toEqual({ done: true, says: 'Mira’s default provider is now Claude.' })
  await expect(change('set-agent-provider', { target: 'Mira' })).resolves.toEqual({
    done: true,
    says: 'Mira has no default provider saved any more.',
  })
  expect(doors.setAgentProvider.mock.calls).toEqual([
    [{ profileId: SLUG, provider: 'claude' }],
    [{ profileId: SLUG, provider: null }],
  ])
})

it('turns a skill off and on with the same command as its button', async () => {
  await askedScreen()
  await expect(change('turn-skill-off', { target: 'recipe-check' })).resolves.toEqual({
    done: true,
    says: 'recipe-check is off for every agent.',
  })
  const byAssistant = doors.skills.mock.lastCall
  await expect(change('turn-skill-off', { target: 'recipe-check' })).resolves.toEqual({
    done: true,
    says: 'recipe-check was off already.',
  })
  await change('turn-skill-on', { target: 'Recipe-Check' })
  const m = mount(
    throughTheClient(SkillsSection, { skills: doors.skills }),
    {},
    { width: 1100, height: 850 },
  )
  await expect.poll(() => m.all('skill-toggle').length).toBe(1)
  const turned = () =>
    doors.skills.mock.calls.filter(([asked]) => asked.operation === 'shared-toggle')
  expect(turned()).toHaveLength(2)
  m.q('skill-toggle').click()
  await expect.poll(() => m.q('skill-toggle').textContent?.trim()).toBe('Turn on')
  expect(turned().at(-1)).toEqual(byAssistant)
})

it('leaves the skills alone that have no button, and says why one was not turned', async () => {
  await askedScreen()
  await expect(change('turn-skill-off', { target: 'ask-and-wait' })).resolves.toEqual(
    refused('is built in'),
  )
  await expect(change('turn-skill-off', { target: 'orchard' })).resolves.toEqual({
    done: false,
    says: 'There is no skill called orchard. There are: recipe-check.',
  })
  skills.state.failSave = true
  await expect(change('turn-skill-off', { target: 'recipe-check' })).resolves.toEqual({
    done: false,
    says: 'fictional save failure',
  })
})
