import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  agentStore,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import type { CreatedSession } from '../../src/shared/runtime-ipc'
import { META, mount, type Mounted } from './harness'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const FIRST = 'Plan the fictional garden.'
const SECOND = 'Count the fictional spoons.'

interface Start {
  readonly launchKey: string | undefined
  opens(sessionId: string): void
  fails(said: string): void
}

/** The page, with every start waiting until the test lets it open or fail. */
async function page() {
  const starts: Start[] = []
  runtime.send.mockImplementation(async () => ({ accepted: true }))
  runtime.createSession.mockImplementation(
    (input) =>
      new Promise((resolve, reject) => {
        starts.push({
          launchKey: input.launchKey,
          opens: (sessionId) => resolve({ ...META, sessionId } as CreatedSession),
          fails: (said) => reject(new Error(said)),
        })
      }),
  )
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => agentStore.loaded.value).toBe(true)
  await expect.poll(() => view.all('prompt-input').length).toBe(1)
  return { view, starts }
}

const box = (view: Mounted) => view.q('prompt-input') as HTMLTextAreaElement

function type(view: Mounted, words: string): void {
  box(view).value = words
  box(view).dispatchEvent(new Event('input', { bubbles: true }))
}

async function send(view: Mounted, words: string, starts: readonly Start[]): Promise<void> {
  const before = starts.length
  type(view, words)
  await expect.poll(() => (view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  view.q('send-prompt').click()
  await expect.poll(() => starts.length).toBe(before + 1)
}

/** Presses New conversation while the first start is on its way. */
async function firstGoesBehind(view: Mounted, starts: readonly Start[]): Promise<void> {
  await send(view, FIRST, starts)
  await expect.poll(() => view.all('cancel-launch').length).toBe(1)
  view.q('new-conversation').click()
  await expect.poll(() => view.all('start-behind').length).toBe(1)
}

it('a second conversation starts while the first is still starting, and the first opens in the list only', async () => {
  const { view, starts } = await page()
  await firstGoesBehind(view, starts)
  expect(view.q('start-behind').textContent).toContain('Starting')
  expect(box(view).value).toBe('')
  expect(view.all('cancel-launch')).toHaveLength(0)

  await send(view, SECOND, starts)
  starts[1]!.opens('fictional-second')
  await expect.poll(() => view.all('new-conversation-surface').length).toBe(0)
  starts[0]!.opens('fictional-first')
  await expect.poll(() => runtime.send.mock.calls.length).toBe(2)
  expect(runtime.send.mock.calls.map(([{ sessionId, text }]) => [sessionId, text])).toEqual([
    ['fictional-second', SECOND],
    ['fictional-first', FIRST],
  ])
  expect(sessions.isLive('fictional-first')).toBe(true)
  expect(view.all('new-conversation-surface')).toHaveLength(0)

  view.q('new-conversation').click()
  await expect.poll(() => view.all('new-conversation-surface').length).toBe(1)
  expect(view.all('start-behind')).toHaveLength(0)
  expect(box(view).value).toBe('')
})

it('one that opens behind the page takes nobody away from what they are writing', async () => {
  const { view, starts } = await page()
  await firstGoesBehind(view, starts)
  type(view, FIRST)
  starts[0]!.opens('fictional-first')
  await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
  await expect.poll(() => view.all('start-behind').length).toBe(0)
  expect(view.all('new-conversation-surface')).toHaveLength(1)
  expect(box(view).value).toBe(FIRST)
})

it('one that fails behind the page says why and gives its words back beside newer ones', async () => {
  const { view, starts } = await page()
  await firstGoesBehind(view, starts)
  type(view, SECOND)
  starts[0]!.fails('The fictional server is gone.')
  await expect.poll(() => box(view).value).toBe(`${SECOND}\n\n${FIRST}`)
  expect(view.host.textContent).toContain('The fictional server is gone.')
  expect(view.all('start-behind')).toHaveLength(0)
})

it('Cancel beside it stops that start alone and gives its words back', async () => {
  const { view, starts } = await page()
  await firstGoesBehind(view, starts)
  await send(view, SECOND, starts)
  view.q('cancel-start-behind').click()
  await expect.poll(() => runtime.cancelLaunch.mock.calls.length).toBe(1)
  expect(runtime.cancelLaunch.mock.calls[0]).toEqual([{ launchKey: starts[0]!.launchKey }])
  starts[0]!.fails('stopped')
  await expect.poll(() => view.all('start-behind').length).toBe(0)
  expect(view.host.textContent).not.toContain('stopped')
  expect(view.all('cancel-launch')).toHaveLength(1)

  starts[1]!.opens('fictional-second')
  await expect.poll(() => view.all('new-conversation-surface').length).toBe(0)
  view.q('new-conversation').click()
  await expect.poll(() => view.all('new-conversation-surface').length).toBe(1)
  expect(box(view).value).toBe(FIRST)
})

it('its words are kept on disk while it is on its way', async () => {
  const { onFile } = recordDraftSaves()
  const { view, starts } = await page()
  await firstGoesBehind(view, starts)
  type(view, SECOND)
  await expect
    .poll(() => onFile().find(({ slot }) => slot === 'new')?.text, { timeout: 5_000 })
    .toBe(`${FIRST}\n\n${SECOND}`)
  starts[0]!.opens('fictional-first')
  await expect
    .poll(() => onFile().find(({ slot }) => slot === 'new')?.text, { timeout: 5_000 })
    .toBe(SECOND)
})
