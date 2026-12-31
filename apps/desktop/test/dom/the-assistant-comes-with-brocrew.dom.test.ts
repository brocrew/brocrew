import {
  agentStore,
  anAssistant,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  openTheFictionalSource,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, windowCleanup, type Mounted } from './harness'
import { entry, page as pageOf } from './library-filter-fixture'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** The person's assistant is there from the start: the first press makes it, and nothing is chosen. */

beforeEach(installRuntimeScreenFixture)
const unmarked = await runtime.agentIdentities()
const cleanUp = windowCleanup()
afterEach(async () => {
  runtime.agentIdentities.mockResolvedValue(unmarked)
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const DESK = 'fictional-desk'
const HERE = 'fictional-source'

async function screen(before?: () => void): Promise<Mounted> {
  await page.viewport(1200, 800)
  before?.()
  await openTheFictionalSource()
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await settle()
  return m
}
/** Nobody has said anything to it in this workspace yet. */
const isNew = () => runtime.assistant.mockResolvedValue({ on: true, conversation: null })
/** What the first press brings about in main. */
function firstPressMakesIt(started?: Promise<void>): void {
  anAssistant(DESK, [], started)
  isNew()
  runtime.startAssistant.mockImplementation(async () => {
    marks(DESK)
    return { on: true, conversation: DESK }
  })
}
/** Main marks its conversation, also while it is off. */
function marks(conversation: string, agent?: string): void {
  runtime.agentIdentities.mockResolvedValue({ ...unmarked, assistant: { conversation, agent } })
}
const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const press = (m: Mounted) => userEvent.click(m.q('assistant-button'))
async function ask(m: Mounted, words: string): Promise<void> {
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
}
const sent = () =>
  runtime.send.mock.calls.map((call) => {
    const [{ sessionId, text }] = call as unknown as [{ sessionId: string; text: string }]
    return [sessionId, text]
  })

it('starts nothing before the first press, which makes it', async () => {
  const m = await screen(firstPressMakesIt)
  await expect.poll(() => m.all('assistant-button').length).toBe(1)
  expect(runtime.startAssistant).not.toHaveBeenCalled()
  expect(runtime.resume).not.toHaveBeenCalled()

  await press(m)
  await expect.poll(() => sessions.isLive(DESK)).toBe(true)
  expect(runtime.startAssistant).toHaveBeenCalledOnce()
  expect(m.q('assistant-first').textContent?.trim()).toBe('Hold the button and speak, or type.')
  expect(m.all('assistant-whole'), 'nothing was said there yet').toHaveLength(0)

  await ask(m, 'What is on the menu?')
  await expect.poll(sent).toEqual([[DESK, 'What is on the menu?']])
  await expect.poll(() => m.all('assistant-first').length).toBe(0)
  await userEvent.click(m.q('assistant-whole'))
  await expect.poll(() => runtime.look.mock.calls.length + sent().length).toBeGreaterThan(0)
  expect(runtime.startAssistant).toHaveBeenCalledOnce()
})

it('keeps what is said while it is being made, and sends it once', async () => {
  let made!: () => void
  let runs!: () => void
  const m = await screen(() => {
    firstPressMakesIt(new Promise((done) => (runs = done)))
    runtime.startAssistant.mockImplementation(
      () =>
        new Promise((done) => {
          made = () => {
            marks(DESK)
            done({ on: true, conversation: DESK })
          }
        }),
    )
  })
  await press(m)
  await ask(m, 'What is on the menu?')
  const saysSo = () => {
    expect(m.q('assistant-heard').textContent).toContain('What is on the menu?')
    expect(m.q('assistant-doing').textContent).toBe('Starting…')
    expect(sent()).toEqual([])
  }
  saysSo()
  await userEvent.fill(box(m), 'And tomorrow')
  made()
  await expect.poll(() => runtime.resume.mock.calls.length).toBe(1)
  await settle()
  saysSo()
  runs()
  await expect.poll(sent).toEqual([[DESK, 'What is on the menu?']])
  await expect.poll(() => box(m).value).toBe('And tomorrow')
  expect(runtime.startAssistant).toHaveBeenCalledOnce()
})

it('says that it needs a provider, leads there, and keeps the words', async () => {
  const m = await screen(() => {
    isNew()
    runtime.startAssistant.mockResolvedValue({ noProvider: true })
  })
  await press(m)
  await expect
    .poll(() => m.all('assistant-needs-provider')[0]?.textContent)
    .toContain('Set up a provider to use your assistant.')
  await ask(m, 'What is on the menu?')
  await expect.poll(() => box(m).value).toBe('What is on the menu?')
  expect(sent()).toEqual([])
  await userEvent.click(m.q('assistant-needs-provider').querySelector('button')!)
  await expect.poll(() => m.all('settings-screen').length).toBe(1)

  firstPressMakesIt()
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
  await expect.poll(sent).toEqual([[DESK, 'What is on the menu?']])
  expect(m.all('assistant-needs-provider')).toHaveLength(0)
})

it('says why it could not be made, and tries again with the next words', async () => {
  const m = await screen(() => {
    isNew()
    runtime.startAssistant.mockRejectedValue(new Error('a fictional reason'))
  })
  await press(m)
  await expect
    .poll(() => m.all('assistant-trouble')[0]?.textContent)
    .toContain('a fictional reason')
  expect(m.q('assistant-trouble').querySelector('button')).toBeNull()
  firstPressMakesIt()
  await ask(m, 'What is on the menu?')
  await expect.poll(sent).toEqual([[DESK, 'What is on the menu?']])
  expect(m.all('assistant-trouble')).toHaveLength(0)
})

it('is switched off and on in Settings', async () => {
  const m = await screen(() => void anAssistant(DESK))
  await userEvent.click(m.q('rail-settings'))
  await userEvent.click(m.q('settings-tab-general'))
  const itsSwitch = () => m.q('assistant-switch') as HTMLInputElement
  await expect.poll(() => itsSwitch().checked).toBe(true)
  await userEvent.click(itsSwitch())
  await expect.poll(() => m.all('assistant-button').length).toBe(0)
  await userEvent.click(itsSwitch())
  await expect.poll(() => m.all('assistant-button').length).toBe(1)

  runtime.switchAssistant.mockRejectedValueOnce(new Error('a fictional reason'))
  await userEvent.click(itsSwitch())
  await expect
    .poll(() => m.q('assistant-setting').textContent)
    .toContain('Could not change the assistant. Try again.')
  expect(itsSwitch().checked).toBe(true)
})

async function marked(conversation: string): Promise<void> {
  marks(conversation)
  await agentStore.load()
  await settle()
}

it.each([true, false])('stands in no list and is not archived, switched on: %s', async (on) => {
  const m = await screen(() => {
    anAssistant(HERE)
    if (!on) runtime.assistant.mockResolvedValue({ on, conversation: null })
  })
  const menu = async () => {
    await userEvent.click(m.q('conversation-more'))
    return m.q('conversation-more-menu').textContent
  }
  if (!on) {
    expect(m.all(`open-session-${HERE}`), 'any other stands there').toHaveLength(1)
    expect(await menu()).toContain('Archive')
    expect(m.all('switch-assistant')).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
  }
  await marked(HERE)
  await expect.poll(() => m.all(`open-session-${HERE}`).length).toBe(0)
  const says = await menu()
  expect(says).toContain(on ? 'Switch off the assistant' : 'Switch on the assistant')
  expect(says).not.toContain('Archive')
  expect(says).toContain('Delete…')
  await userEvent.keyboard('{Escape}')
  await userEvent.click(m.q('new-conversation'))
  await expect.poll(() => m.all('recent-conversations').length).toBe(1)
  expect(m.all(`recent-conversation-${HERE}`)).toHaveLength(0)
})

it('offers the same in All conversations as in its own menu', async () => {
  const rows = [HERE, DESK].map((id) => entry({ id, recordId: id, readable: true }))
  const m = await screen(() => {
    anAssistant(HERE)
    marks(HERE)
    window.api.runtime.listLibrary = async () => pageOf({ entries: rows, matched: rows.length })
  })
  await userEvent.click(m.q('rail-sessions'))
  await expect.poll(() => m.all(`library-read-${HERE}`).length).toBe(1)
  const itsSwitch = () => m.q(`library-switch-assistant-${HERE}`)
  expect(m.all(`library-archive-${HERE}`)).toHaveLength(0)
  expect(m.all(`library-delete-${HERE}`)).toHaveLength(1)
  expect(m.all(`library-archive-${DESK}`), 'any other is archived there').toHaveLength(1)
  expect(m.all(`library-switch-assistant-${DESK}`)).toHaveLength(0)

  runtime.switchAssistant.mockRejectedValueOnce(new Error('a fictional reason'))
  await userEvent.click(itsSwitch())
  await expect
    .poll(() => m.q(`library-row-${HERE}`).textContent)
    .toContain('Could not change the assistant. Try again.')
  await userEvent.click(itsSwitch())
  await expect.poll(() => itsSwitch().textContent?.trim()).toBe('Switch on the assistant')
  expect(m.all('assistant-button')).toHaveLength(0)
  await userEvent.click(itsSwitch())
  await expect.poll(() => m.all('assistant-button').length).toBe(1)
})

it('leaves its agent out of the team', async () => {
  marks(DESK, 'editor')
  const m = await screen()
  await userEvent.click(m.q('rail-team'))
  await expect.poll(() => m.all('team-count').length).toBe(1)
  await settle()
  expect(m.all('team-card-editor')).toHaveLength(0)
  runtime.agentIdentities.mockResolvedValue(unmarked)
  await agentStore.load()
  await expect.poll(() => m.all('team-card-editor').length).toBe(1)
})

it('keeps at the lower right on the page New conversation, whose message box is at the top', async () => {
  const m = await screen(() => void anAssistant(DESK))
  await userEvent.click(m.q('new-conversation'))
  await expect.poll(() => m.all('recent-conversations').length).toBe(1)
  await settle()
  const at = m.q('assistant-button').getBoundingClientRect()
  expect(at.bottom).toBeGreaterThan(740)
  expect(at.right).toBeGreaterThan(1140)
})
