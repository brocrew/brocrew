import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { page } from 'vitest/browser'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { createTranscript } from '../../src/renderer/src/lib/transcript'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { META, drawerProps, mount, unmountAll, visible } from './harness'
import { idlePanel, OWNER } from './sub-agents-idle-fixture'
import { memoryStorage } from './memory-storage'
import { drawnReady } from './drawn'
import { aDocument, withDocuments } from './person-documents.fixture'

const KEY = 'brobot2.cardRunningNowChoice'
const viewport = { width: innerWidth, height: innerHeight }
let storage: Storage
let chatTheme: string | null

beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  chatTheme = document.documentElement.getAttribute('data-chat-theme')
  applyTheme(null)
  document.documentElement.setAttribute('data-chat-theme', 'light')
})
afterEach(async () => {
  unmountAll()
  vi.unstubAllGlobals()
  screenFacts().update({ reading: null, railSays: null })
  if (chatTheme === null) document.documentElement.removeAttribute('data-chat-theme')
  else document.documentElement.setAttribute('data-chat-theme', chatTheme)
  await page.viewport(viewport.width, viewport.height)
})

function panel(height = 1400, conversation = ref(OWNER)) {
  const scene = idlePanel(1)
  screenFacts().update({
    reading: scene.reading,
    railSays: scene.rail(),
  })
  const state = createTranscript()
  state.background.running = [{ id: 'map-check', kind: 'shell', description: 'Check the map' }]
  mount(IconSprite, {})
  const { Host } = withDocuments(
    SessionDrawer,
    () =>
      drawerProps({
        session: { ...META, sessionId: conversation.value },
        state,
        identities: scene.identities,
      }),
    async () => [aDocument({ id: 'doc_map', conversations: [OWNER] })],
  )
  return mount(Host, {}, { width: 400, height })
}

it('keeps the running count on a saved fold and leaves agent information visible', async () => {
  const view = panel()
  const run = view.q('panel-agents')
  const button = run.querySelector<HTMLButtonElement>('.head > button')
  expect(button, 'Jobs has no shared collapse control').not.toBeNull()
  expect(button!.textContent).toContain('Jobs')
  expect(button!.textContent).toContain('(1)')
  button!.click()
  await nextTick()
  expect(visible(view.q('running-now-rows'))).toBe(false)
  expect(visible(view.q('session-bot'))).toBe(true)
  expect(view.all('told-index')).toHaveLength(0)
  expect(view.all('card-files')).toHaveLength(0)
  expect(storage.getItem(KEY)).toBe('true')
  const saved = storage.getItem(KEY)!
  unmountAll()
  storage = memoryStorage()
  storage.setItem(KEY, saved)
  vi.stubGlobal('localStorage', storage)
  const again = panel()
  expect(visible(again.q('running-now-rows'))).toBe(false)
  again.q('panel-agents').querySelector<HTMLButtonElement>('.head > button')!.click()
  await nextTick()
  expect(visible(again.q('running-now-rows'))).toBe(true)
  expect(storage.getItem(KEY)).toBe('false')
})

it('matches neighboring cards and keeps the instructions-to-first-card spacing', async () => {
  await page.viewport(1180, 1400)
  const view = panel()
  await nextTick()
  await drawnReady()
  const run = view.q('panel-agents')
  const task = view.q('card-task')
  expect(view.all('card-files')).toHaveLength(0)
  expect(view.all('cast-sub-agents')).toHaveLength(1)
  const style = getComputedStyle(task)
  for (const other of [run]) {
    const actual = getComputedStyle(other)
    for (const property of [
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'borderTopWidth',
      'borderRadius',
    ] as const)
      expect(actual[property], property).toBe(style[property])
  }
  expect(run.getBoundingClientRect().left).toBe(task.getBoundingClientRect().left)
  expect(run.getBoundingClientRect().width).toBe(task.getBoundingClientRect().width)
  const gap = parseFloat(style.marginBottom)
  expect(run.getBoundingClientRect().top - task.getBoundingClientRect().bottom).toBeCloseTo(gap)
  expect(view.host.querySelector('[data-cy="card-agent"]')).toBeNull()
  if (import.meta.env.VITE_RUNNING_SECTION_CAPTURE)
    await page.screenshot({
      element: view.host,
      path: `${import.meta.env.VITE_RUNNING_SECTION_CAPTURE}/classic-open.png`,
    })
  run.querySelector<HTMLButtonElement>('.head > button')!.click()
  await nextTick()
  await drawnReady()
  expect(visible(view.q('running-now-rows'))).toBe(false)
  if (import.meta.env.VITE_RUNNING_SECTION_CAPTURE)
    await page.screenshot({
      element: view.host,
      path: `${import.meta.env.VITE_RUNNING_SECTION_CAPTURE}/classic-collapsed.png`,
    })
})

it('ends with the agents started here, below the task and the jobs', async () => {
  const view = panel()
  await nextTick()
  const parts = ['card-task', 'panel-agents', 'cast-sub-agents'].map((hook) => view.q(hook))
  const tops = parts.map((part) => part.getBoundingClientRect().top)
  expect(tops).toEqual([...tops].sort((a, b) => a - b))
  expect(view.q('panel-body').lastElementChild?.contains(parts[2]!)).toBe(true)
})

it('shows the panel of another conversation from its top', async () => {
  const conversation = ref(OWNER)
  const view = panel(420, conversation)
  await nextTick()
  const body = view.q('panel-body')
  body.scrollTop = body.scrollHeight
  expect(body.scrollTop).toBeGreaterThan(0)
  conversation.value = 'fictional-reader-1'
  await nextTick()
  expect(body.isConnected && body.scrollHeight > body.clientHeight, 'still long enough').toBe(true)
  expect(body.scrollTop).toBe(0)
})
