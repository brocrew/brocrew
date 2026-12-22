import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import SkillsSection from '../../src/renderer/src/components/SkillsSection.vue'
import { fictionalSkills } from '../../look/fixtures/skills'
import { settingsWindow } from '../../look/fixtures/settings-window'
import type { SkillsWindow } from '../../src/shared/skills-window'
import { mount, unmountAll } from './harness'
import { throughTheClient } from './through-the-client'
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})
async function ready(bridge?: SkillsWindow, fixture = fictionalSkills()) {
  const m = mount(
    throughTheClient(SkillsSection, { skills: bridge ?? fixture.bridge }),
    {},
    { width: 1100, height: 850 },
  )
  await vi.waitFor(() => expect(m.all('skills-loading')).toHaveLength(0))
  return { m, ...fixture }
}
it('shows loading before an empty answer and a real empty state only afterwards', async () => {
  let release!: () => void
  const pending = new Promise<void>((done) => {
    release = done
  })
  const m = mount(
    throughTheClient(SkillsSection, {
      skills: async () => {
        await pending
        return { operation: 'shared-list', skills: [] }
      },
    }),
    {},
  )
  await nextTick()
  expect(m.q('skills-loading').getAttribute('aria-busy')).toBe('true')
  expect(m.all('skills-empty')).toHaveLength(0)
  release()
  await vi.waitFor(() => expect(m.q('skills-empty').textContent).toBe('No skills yet.'))
})
it('a failed initial read is never presented as an empty folder', async () => {
  const { m } = await ready(async () => {
    throw new Error('fictional read failure')
  })
  expect(m.q('skills-status').textContent).toBe('Skills could not be read: fictional read failure')
  expect(m.all('skills-empty')).toHaveLength(0)
})
it('a retry after a failed first read keeps the error and draws no loading cards', async () => {
  let asked = 0
  const { m } = await ready(() => {
    if (++asked === 1) return Promise.reject(new Error('fictional read failure'))
    return new Promise(() => {})
  })
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(asked).toBe(2)
  expect(m.q('skills-status').textContent).toContain('fictional read failure')
  expect(m.all('skills-loading')).toHaveLength(0)
})
it('lists built-in and shared text without versions, agent choices or an editor', async () => {
  const { m } = await ready()
  expect(m.all('skill-row')).toHaveLength(2)
  expect(m.all('skill-toggle')).toHaveLength(1)
  expect(m.q('skill-toggle').textContent).toBe('Turn off')
  expect(m.q('skill-toggle').getAttribute('aria-label')).toBe('Turn off recipe-check')
  const text = m
    .all('skill-source')
    .map((one) => one.textContent)
    .join(' ')
  expect(text).toContain('Check the flour, water and timing.')
  expect(text).not.toContain('name: recipe-check')
  for (const hook of ['skills-add', 'skill-editor', 'skill-agent-row', 'skill-on', 'skill-version'])
    expect(m.all(hook)).toHaveLength(0)
  expect(m.host.textContent).not.toContain('Version:')
})
it('turns a whole shared skill off and back on, retaining its text', async () => {
  const { m } = await ready()
  const original = m.all('skill-source').map((one) => one.textContent)
  m.q('skill-toggle').click()
  await vi.waitFor(() => expect(m.q('skill-toggle').textContent).toBe('Turn on'))
  expect(m.all('skill-source').map((one) => one.textContent)).toEqual(original)
  m.q('skill-toggle').click()
  await vi.waitFor(() => expect(m.q('skill-toggle').textContent).toBe('Turn off'))
})
it('keeps the last list and readable text while reading and after a failed read', async () => {
  const { m, state } = await ready()
  let release!: () => void
  state.pendingList = new Promise<void>((done) => {
    release = done
  })
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(m.all('skill-row')).toHaveLength(2)
  expect(m.all('skills-loading')).toHaveLength(0)
  expect((m.q('skill-toggle') as HTMLButtonElement).disabled).toBe(false)
  state.failRead = true
  release()
  await vi.waitFor(() =>
    expect(m.q('skills-status').textContent).toBe(
      'Skills could not be read: fictional read failure',
    ),
  )
  expect(m.all('skill-row')).toHaveLength(2)
})
it('a refused move keeps the previous state and text', async () => {
  const { m, state } = await ready()
  state.failSave = true
  m.q('skill-toggle').click()
  await vi.waitFor(() =>
    expect(m.q('skills-status').textContent).toBe(
      'The skill was not saved: fictional save failure',
    ),
  )
  expect(m.q('skill-toggle').textContent).toBe('Turn off')
  expect(m.all('skill-source')[1]!.textContent).toContain('Check the flour')
})
it('a refused move during a background read leaves later reads running', async () => {
  const fixture = fictionalSkills()
  let held: Promise<void> | null = null
  let release!: () => void
  const bridge = vi.fn<SkillsWindow>(async (request) => {
    if (request.operation === 'shared-toggle') throw new Error('fictional save failure')
    if (held) await held
    return fixture.bridge(request)
  })
  const { m } = await ready(bridge, fixture)
  held = new Promise<void>((done) => (release = done))
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  held = null
  m.q('skill-toggle').click()
  await vi.waitFor(() =>
    expect(m.q('skills-status').textContent).toBe(
      'The skill was not saved: fictional save failure',
    ),
  )
  release()
  await nextTick()
  const reads = bridge.mock.calls.length
  window.dispatchEvent(new Event('focus'))
  await vi.waitFor(() => expect(bridge.mock.calls.length).toBe(reads + 1))
  expect(bridge.mock.calls.at(-1)![0]).toEqual({ operation: 'shared-list' })
})
it('disables another move until the pending move finishes', async () => {
  const fixture = fictionalSkills()
  let release!: () => void
  const pending = new Promise<void>((done) => {
    release = done
  })
  const bridge: SkillsWindow = async (request) => {
    if (request.operation === 'shared-toggle') await pending
    return fixture.bridge(request)
  }
  const { m } = await ready(bridge, fixture)
  m.q('skill-toggle').click()
  await nextTick()
  expect((m.q('skill-toggle') as HTMLButtonElement).disabled).toBe(true)
  release()
  await vi.waitFor(() => expect(m.q('skill-toggle').textContent).toBe('Turn on'))
})
it('reaches the simplified page through the real Settings tab', async () => {
  const m = mount(settingsWindow('providers', 'classic'), {}, { width: 1180, height: 900 })
  m.q('settings-tab-skills').click()
  await vi.waitFor(() => expect(m.all('skill-row')).toHaveLength(2))
  expect(m.all('skill-toggle')).toHaveLength(1)
})

it.each(['shared-list', 'shared-toggle'] as const)(
  'shows the actual rejected %s file and cause',
  async (operation) => {
    const fixture = fictionalSkills()
    const cause = `EACCES: permission denied, open '/fictional/skills/recipe-check/SKILL.md'`
    const bridge: SkillsWindow = (request) =>
      request.operation === operation ? Promise.reject(new Error(cause)) : fixture.bridge(request)
    const { m } = await ready(bridge, fixture)
    if (operation === 'shared-toggle') m.q('skill-toggle').click()
    await vi.waitFor(() => expect(m.q('skills-status').textContent).toContain(cause))
    expect(m.all('skills-empty')).toHaveLength(0)
  },
)
