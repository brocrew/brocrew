import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { newAgentDraftSlot } from '../../src/shared/saved-drafts'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import { draftKey, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { DEFAULT_PROFILE_ID, type RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'

/**
 * A provider can take many seconds to start before it takes a first message. The conversation is on
 * screen by then, and the start page is free again: what is sent from it must start at once, not
 * wait behind the message before it.
 */

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(() => {
  forgetClientModelLists()
  installRuntimeScreenFixture()
})
afterEach(disposeRuntimeScreenFixture)

const FIRST = 'Plan the fictional garden.'
const SECOND = 'Water the fictional roses.'

type Page = 'front' | 'agent'
const PAGES: Page[] = ['front', 'agent']
const slotOf = (page: Page): string =>
  page === 'front' ? NEW_CONVERSATION : newAgentDraftSlot('editor')

/** A window whose first message is on its way for as long as the test holds it. */
async function whileTheFirstIsOnItsWay(page: Page) {
  let taken!: () => void
  let refused!: (why: Error) => void
  runtime.send.mockReset()
  runtime.send.mockImplementationOnce(
    () =>
      new Promise<void>((resolve, reject) => {
        taken = resolve
        refused = reject
      }),
  )
  runtime.send.mockResolvedValue(undefined)
  for (const sessionId of ['fictional-first', 'fictional-second', 'fictional-third'])
    runtime.createSession.mockResolvedValueOnce({
      ...META,
      sessionId,
      profileId: page === 'front' ? DEFAULT_PROFILE_ID : 'editor',
    })
  const drafts = recordDraftSaves()
  const view = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  const form = (): HTMLElement | null =>
    view.host.querySelector(
      page === 'front' ? '[data-cy="new-conversation-surface"]' : '[data-cy="start-as-agent"]',
    )
  const box = () => form()?.querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]') ?? null
  const button = () => form()?.querySelector<HTMLButtonElement>('[data-cy="send-prompt"]') ?? null
  const open = async () => {
    if (page === 'front') view.q('new-conversation').click()
    else useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await expect.poll(box).not.toBeNull()
  }
  const type = async (words: string) => {
    box()!.value = words
    box()!.dispatchEvent(new Event('input', { bubbles: true }))
    await expect.poll(() => button()?.disabled).toBe(false)
  }
  await open()
  await type(FIRST)
  button()!.click()
  await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
  await expect.poll(form).toBeNull()
  return {
    ...drafts,
    view,
    box,
    button,
    open,
    type,
    taken: () => taken(),
    refused: (why: string) => refused(new Error(why)),
  }
}

it.each(PAGES)('the %s page starts a second conversation at the first press', async (page) => {
  const { box, button, open, type, taken } = await whileTheFirstIsOnItsWay(page)
  await open()
  await type(SECOND)
  // Pressed twice: one conversation starts.
  const send = button()!
  send.click()
  send.click()
  await expect.poll(() => runtime.send.mock.calls.length).toBe(2)
  expect(runtime.send.mock.calls[1]![0]).toMatchObject({
    sessionId: 'fictional-second',
    text: SECOND,
  })
  taken()
  await open()
  expect(box()!.value).toBe('')
  expect(runtime.createSession).toHaveBeenCalledTimes(2)
})

it.each(PAGES)(
  'from the %s page, a first message refused late goes to its own conversation',
  async (page) => {
    const { box, open, type, refused, lastSave, onFile } = await whileTheFirstIsOnItsWay(page)
    await open()
    await type(SECOND)
    refused('The fictional provider did not start.')
    await expect
      .poll(() => {
        lastSave()
        return onFile()
      })
      .toEqual(
        expect.arrayContaining([
          { slot: draftKey('fictional-first'), text: FIRST, attached: [] },
          { slot: slotOf(page), text: SECOND, attached: [] },
        ]),
      )
    expect(box()!.value).toBe(SECOND)
  },
)

it.each(PAGES)(
  'closing the app while a message from the %s page is on its way keeps it with its conversation',
  async (page) => {
    const { box, open, taken, lastSave, onFile } = await whileTheFirstIsOnItsWay(page)
    await open()
    expect(box()!.value).toBe('')
    lastSave()
    expect(onFile()).toEqual([{ slot: draftKey('fictional-first'), text: FIRST, attached: [] }])
    taken()
  },
)

it.each(PAGES.flatMap((page) => [[page, 'before'] as const, [page, 'after'] as const]))(
  'what the %s page sent is in its conversation all along and once, its row %s the answer',
  async (page, row) => {
    const { view, taken } = await whileTheFirstIsOnItsWay(page)
    const transcript = () => view.q('transcript').innerText
    const times = () => transcript().split(FIRST).length - 1
    await expect.poll(times).toBe(1)
    expect(view.q('queued-state').textContent).toContain('Sending…')
    expect(transcript()).not.toContain('Nothing to show yet')
    const seen = new Set<number>()
    const watching = new MutationObserver(() => seen.add(times()))
    watching.observe(view.host, { childList: true, subtree: true, characterData: true })

    const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
    if (row === 'after') {
      taken()
      await settle()
    }
    for (const [hear] of runtime.onEvent.mock.calls as unknown as [
      (row: RuntimeEventMessage) => void,
    ][])
      hear({
        sessionId: 'fictional-first',
        ordinal: 0,
        at: 1_800_000_000_000,
        event: { type: 'user_turn', text: FIRST, humanInitiated: true },
      })
    await expect.poll(() => view.host.querySelector('[data-cy="queued-state"]')).toBeNull()
    if (row === 'before') taken()
    await settle()
    watching.disconnect()
    expect([...seen]).toEqual([1])
  },
)

it.each(PAGES)('a first message from the %s page that is refused leaves no row', async (page) => {
  const { view, refused } = await whileTheFirstIsOnItsWay(page)
  await expect.poll(() => view.q('transcript').innerText).toContain(FIRST)
  refused('The fictional provider did not start.')
  await expect.poll(() => view.q('transcript').innerText).not.toContain(FIRST)
  expect((view.q('prompt-input') as HTMLTextAreaElement).value).toBe(FIRST)
})
