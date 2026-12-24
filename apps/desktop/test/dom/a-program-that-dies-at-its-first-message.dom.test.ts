import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  agentStore,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import type {
  AgentIdentities,
  CreatedSession,
  RuntimeEventMessage,
} from '../../src/shared/runtime-ipc'
import { META, mount, type Mounted } from './harness'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/** A person who has not chosen Ask or Auto yet, so the first start saves the choice. */
const FIRST_START: AgentIdentities = {
  identities: [],
  use: [],
  foldersWithoutARow: [],
  defaultApprovalMode: 'ask',
  defaultApprovalModeChosen: false,
  externalMcpServers: [],
}
const WORDS = 'Plan the fictional garden.'
const SAID = "Claude couldn't start. Try again."
const ID = 'fictional-first'

/** The rows the host writes as a program ends before its conversation began. */
const ROWS = [
  {
    type: 'error',
    message: 'The program exited.',
    fatal: true,
    presentation: { message: SAID, level: 'error', terminal: true },
  },
  { type: 'status', state: 'errored' },
].map((event, ordinal) => ({ sessionId: ID, ordinal, at: 1, event }) as RuntimeEventMessage)

/**
 * The person presses Send on their first start and the program dies `when`. `meanwhile` is what the
 * person does while their choice is being saved, just before it dies then.
 */
async function sendWhileItDies(
  when: 'before it opens' | 'as the choice is saved',
  meanwhile: (view: Mounted) => Promise<void> = async () => {},
) {
  // The store listens from the moment the window has one, which is before this page is drawn.
  const heard = runtime.onEvent.mock.calls as unknown as [(row: RuntimeEventMessage) => void][]
  const dies = () => ROWS.forEach((row) => heard.forEach(([listener]) => listener(row)))
  runtime.look.mockImplementation(async ({ sessionId }) => ({
    ...META,
    sessionId,
    handover: 'recorded',
    history: { entries: ROWS, from: 0, hasOlder: false, turnAligned: true } as never,
  }))
  runtime.agentIdentities.mockResolvedValue(FIRST_START)
  const saved = vi.fn()
  const bridge = window.api.runtime as unknown as Record<string, unknown>
  bridge.setDefaultApprovalMode = async (input: { mode: 'ask' | 'auto' }) => {
    if (when === 'as the choice is saved') {
      await meanwhile(view)
      dies()
      // Long enough for the window to have let go of a conversation that ended off its screen.
      await new Promise((done) => setTimeout(done, 30))
    }
    saved()
    return { defaultApprovalMode: input.mode }
  }
  runtime.createSession.mockImplementation(async () => {
    if (when === 'before it opens') dies()
    return { ...META, sessionId: ID } as CreatedSession
  })
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => agentStore.loaded.value).toBe(true)
  await expect.poll(() => view.all('choose-auto').length).toBe(1)
  view.q('choose-auto').click()
  const box = () => view.q('prompt-input') as HTMLTextAreaElement
  box().value = WORDS
  box().dispatchEvent(new Event('input', { bubbles: true }))
  await expect.poll(() => (view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  view.q('send-prompt').click()
  await expect.poll(() => saved.mock.calls.length).toBe(1)
  return { view, box }
}

it.each(['before it opens', 'as the choice is saved'] as const)(
  'a program that dies %s is said once in its conversation, which Send continues',
  async (when) => {
    const { view, box } = await sendWhileItDies(when)
    await expect.poll(() => view.all('what-the-notice-says').length).toBe(1)
    const told = [
      ...view.all('what-the-notice-says'),
      ...view.all('session-error'),
      ...view.all('command-error'),
    ]
    expect(told.map((one) => one.textContent?.trim())).toEqual([SAID])
    await expect.poll(() => box().value).toBe(WORDS)
    expect(runtime.send).not.toHaveBeenCalled()

    runtime.startAndSend.mockResolvedValue(new Promise(() => {}))
    await expect.poll(() => (view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
    view.q('send-prompt').click()
    await expect.poll(() => runtime.startAndSend.mock.calls.length).toBe(1)
    expect(runtime.startAndSend.mock.calls[0]![0]).toMatchObject({ sessionId: ID, text: WORDS })
    expect(runtime.createSession).toHaveBeenCalledTimes(1)
  },
)

it('leaves a person who went elsewhere where they are, and lets the ended conversation go', async () => {
  const { view } = await sendWhileItDies('as the choice is saved', async (screen) => {
    screen.q('rail-scheduled').click()
    await expect.poll(() => screen.all('prompt-input').length).toBe(0)
  })
  await expect.poll(() => sessions.get(ID)).toBeNull()
  expect(view.all('prompt-input')).toHaveLength(0)
  expect(view.all('what-the-notice-says')).toHaveLength(0)
})

it('lets go of a conversation that opened and then ended while another page is shown', async () => {
  const release = sessions.keepUntilShown(ID)
  await sessions.look(ID)
  expect(sessions.get(ID)).not.toBeNull()
  sessions.forget(ID)
  expect(sessions.get(ID)).not.toBeNull()
  release()
  expect(sessions.get(ID)).toBeNull()
  await sessions.look(ID)
  sessions.forget(ID)
  expect(sessions.get(ID)).toBeNull()
})
