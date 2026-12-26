import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeLocator, harnessWithTab, removeHarnessesWithTab } from './fakes.js'
import { createAgentChromeTools } from '../src/tools/index.js'

afterEach(async () => {
  vi.restoreAllMocks()
  await removeHarnessesWithTab()
})
async function setup() {
  const { h, tabId, page, tab } = await harnessWithTab()
  tab.refs = new Set(['e1'])
  const locator = new FakeLocator('aria-ref=e1')
  vi.spyOn(page, 'locator').mockReturnValue(locator)
  const tools = createAgentChromeTools(h.deps)
  const failure = async (tool: string, args: Record<string, unknown>, signal?: AbortSignal) => {
    try {
      await tools.find((t) => t.definition.name === tool)!.execute(args, { signal })
    } catch (error) {
      return (error as Error).message
    }
    throw new Error('expected a failure')
  }
  return { h, page, tabId, locator, failure }
}

it('a call behind a held tab fails within its own timeout, and never acts later', async () => {
  const { h, page, tabId, locator, failure } = await setup()
  let release!: () => void
  const held = h.deps.serializer.runExclusive(tabId, () => new Promise<void>((r) => (release = r)))
  const message = await failure('click', { tabId, ref: 'e1', timeoutMs: 200 })
  expect(message).toBe(
    `tab ${tabId} was not ready within 1 s (an earlier call on this tab is still running); nothing was sent`,
  )
  release()
  await held
  await new Promise((r) => setTimeout(r, 20))
  expect(locator.calls).toEqual([])
  expect(page.mouseCalls).toEqual([])
})

it('a window lookup that does not answer fails within the timeout with nothing sent', async () => {
  const { h, page, tabId, locator, failure } = await setup()
  vi.spyOn(h.browser, 'usePage').mockImplementation(
    (_profile, _page, signal) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
  )
  expect(await failure('click', { tabId, ref: 'e1', timeoutMs: 200 })).toBe(
    `tab ${tabId} was not ready within 1 s (the page did not answer); nothing was sent. If it stays like this, leave the page with navigate or close its tab; the same site can need about 10 seconds before it opens again`,
  )
  expect(locator.calls).toEqual([])
  expect(page.mouseCalls).toEqual([])
})

it('a snapshot on an unresponsive page explains its timeout', async () => {
  const { page, tabId, failure } = await setup()
  const snapshot = vi.spyOn(page, 'ariaSnapshot').mockRejectedValue(
    Object.assign(new Error('page.ariaSnapshot: Timeout 10000ms exceeded'), {
      name: 'TimeoutError',
    }),
  )
  expect(await failure('snapshot', { tabId, timeoutMs: 10_000 })).toBe(
    `Reading tab ${tabId} timed out: the page is still loading or does not answer. Try again, or go to another address with navigate.`,
  )
  expect(snapshot).toHaveBeenCalledWith({ mode: 'ai', timeout: 10_000 })
})

it('a call cancelled while it waits for the tab says so and never acts', async () => {
  const { h, page, tabId, locator, failure } = await setup()
  let release!: () => void
  const held = h.deps.serializer.runExclusive(tabId, () => new Promise<void>((r) => (release = r)))
  const cancel = new AbortController()
  const pending = failure('click', { tabId, ref: 'e1' }, cancel.signal)
  cancel.abort()
  expect(await pending).toBe(`cancelled before tab ${tabId} was ready; nothing was sent`)
  release()
  await held
  await new Promise((r) => setTimeout(r, 20))
  expect(locator.calls).toEqual([])
  expect(page.mouseCalls).toEqual([])
})

it.each([
  [{ text: 'Paid' }, 'the text "Paid" did not appear'],
  [{ text: 'Paid', state: 'hidden' }, 'the text "Paid" did not go away'],
  [{ ref: 'e1' }, 'ref e1 did not appear'],
  [{ urlIncludes: '/done' }, 'the address did not come to contain "/done"'],
  [{ loadState: 'load' }, 'the page did not reach load'],
])('wait_for says what did not happen: %o', async (args, missed) => {
  const { page, tabId, locator, failure } = await setup()
  const late = Object.assign(new Error('Timeout 1000ms exceeded.\nCall log:\n  - waiting'), {
    name: 'TimeoutError',
  })
  vi.spyOn(page, 'getByText').mockReturnValue(locator as never)
  vi.spyOn(locator, 'waitFor').mockRejectedValue(late)
  Object.assign(page, {
    waitForURL: () => Promise.reject(late),
    waitForLoadState: () => Promise.reject(late),
  })
  expect(await failure('wait_for', { tabId, ...args, timeoutMs: 1000 })).toBe(
    `${missed} in the time given; snapshot shows the page as it is now`,
  )
})

it('a cancelled wait_for releases its tab for the next call', async () => {
  const { h, page, tabId, locator, failure } = await setup()
  const entered = Promise.withResolvers<void>()
  vi.spyOn(page, 'getByText').mockReturnValue(locator as never)
  vi.spyOn(locator, 'waitFor').mockImplementation((options) => {
    const signal = (options as { signal?: AbortSignal } | undefined)?.signal
    entered.resolve()
    return new Promise((_resolve, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      }),
    )
  })
  const cancel = new AbortController()
  const oldCall = failure('wait_for', { tabId, text: 'never' }, cancel.signal)
  await entered.promise
  cancel.abort()
  const nextCall = h.call('evaluate', { tabId, expression: 'document.title' })
  const nextFinished = await Promise.race([
    nextCall.then(() => true),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), 500)),
  ])
  await Promise.allSettled([oldCall, nextCall])
  expect(nextFinished).toBe(true)
  expect(locator.waitFor).toHaveBeenCalledOnce()
})

it('wait_for keeps its full condition budget after the tab becomes ready', async () => {
  const { h, page, tabId, locator } = await setup()
  vi.spyOn(h.browser, 'usePage').mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  vi.spyOn(page, 'getByText').mockReturnValue(locator as never)
  const wait = vi.spyOn(locator, 'waitFor').mockResolvedValue(undefined)
  await h.call('wait_for', { tabId, text: 'ready', timeoutMs: 300 })
  expect(wait).toHaveBeenCalledOnce()
  expect(wait.mock.calls[0]![0]).toMatchObject({ timeout: expect.any(Number) })
  expect((wait.mock.calls[0]![0] as { timeout: number }).timeout).toBeGreaterThan(280)
})

it("a click runs Playwright's checks without input, then Playwright's own click", async () => {
  const { h, page, tabId, locator } = await setup()
  await h.call('click', { tabId, ref: 'e1', button: 'right', double: true })
  expect(locator.calls).toEqual([
    ['click', expect.objectContaining({ button: 'right', clickCount: 2, trial: true })],
    ['click', expect.objectContaining({ button: 'right', clickCount: 2 })],
  ])
  expect(locator.calls[1]![1]).not.toHaveProperty('trial')
  expect(page.mouseCalls).toEqual([])
})

it('a click whose checks fail says nothing was sent on its first line', async () => {
  const { tabId, locator, failure } = await setup()
  vi.spyOn(locator, 'click').mockRejectedValueOnce(
    new Error('locator.click: Timeout 15000ms exceeded.\nCall log:\n  - element is not stable'),
  )
  expect(await failure('click', { tabId, ref: 'e1' })).toBe(
    'locator.click: Timeout 15000ms exceeded.; nothing was sent\nCall log:\n  - element is not stable',
  )
  expect(locator.click).toHaveBeenCalledOnce()
})

it('a click cancelled after its checks says nothing was sent and does not click', async () => {
  const { tabId, locator, failure } = await setup()
  const cancel = new AbortController()
  const click = vi.spyOn(locator, 'click').mockImplementation(async () => cancel.abort())
  expect(await failure('click', { tabId, ref: 'e1' }, cancel.signal)).toBe(
    'cancelled; nothing was sent',
  )
  expect(click).toHaveBeenCalledOnce()
})

it('passes caller cancellation to Playwright actionability and click', async () => {
  const { h, tabId, locator } = await setup()
  const stop = new AbortController()
  const click = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'click')!
  await click.execute({ tabId, ref: 'e1' }, { signal: stop.signal })
  expect(locator.calls).toHaveLength(2)
  expect(locator.calls[0]![1]).toMatchObject({ signal: stop.signal, trial: true })
  expect(locator.calls[1]![1]).toMatchObject({ signal: stop.signal })
})

it('passes caller cancellation to the native page condition wait', async () => {
  const { h, tabId, page, locator } = await setup()
  vi.spyOn(page, 'getByText').mockReturnValue(locator as never)
  const stop = new AbortController()
  const wait = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'wait_for')!
  await wait.execute({ tabId, text: 'fictional' }, { signal: stop.signal })
  expect(locator.calls[0]![1]).toMatchObject({ signal: stop.signal })
})

it('does not dispatch later drag steps when the caller leaves during a held move', async () => {
  const { h, page, tabId } = await setup()
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  vi.spyOn(page.mouse, 'move').mockImplementationOnce(async () => {
    entered.resolve()
    await release.promise
  })
  const stop = new AbortController()
  const mouse = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'mouse')!
  const pending = mouse.execute(
    { tabId, action: 'drag', x: 1, y: 2, x2: 3, y2: 4, timeoutMs: 500 },
    { signal: stop.signal },
  )
  await entered.promise
  stop.abort()
  release.resolve()
  await expect(pending).rejects.toBeDefined()
  expect(page.mouseCalls).toEqual([])
})

it('a drag whose first move hangs ends in time, and sends no later step once the move is through', async () => {
  const { h, page, tabId } = await setup()
  const release = Promise.withResolvers<void>()
  vi.spyOn(page.mouse, 'move').mockImplementationOnce(() => release.promise)
  const mouse = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'mouse')!
  await expect(
    mouse.execute({ tabId, action: 'drag', x: 1, y: 2, x2: 3, y2: 4, timeoutMs: 30 }, {}),
  ).rejects.toThrow('completion unknown')
  release.resolve()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(page.mouseCalls).toEqual([])
})

it('a drag that hangs with the button down lets go of it as the call ends', async () => {
  const { h, page, tabId } = await setup()
  const release = Promise.withResolvers<void>()
  vi.spyOn(page.mouse, 'down').mockImplementationOnce(() => release.promise)
  const mouse = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'mouse')!
  await expect(
    mouse.execute({ tabId, action: 'drag', x: 1, y: 2, x2: 3, y2: 4, timeoutMs: 30 }, {}),
  ).rejects.toThrow('completion unknown')
  expect(page.mouseCalls.map(([name]) => name)).toEqual(['move', 'up'])
  // The page goes on: neither the rest of the drag nor a second release follows.
  release.resolve()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(page.mouseCalls.map(([name]) => name)).toEqual(['move', 'up'])
})

it.each([
  ['mouse', { action: 'click', x: 1, y: 2 }],
  ['press_key', { key: 'Enter' }],
  ['scroll', { dy: 100 }],
])('%s on a page that never takes it ends in time, and the tab goes on', async (name, args) => {
  const { h, page, tabId } = await setup()
  const never = () => new Promise<never>(() => {})
  vi.spyOn(page.mouse, 'click').mockImplementation(never)
  vi.spyOn(page.mouse, 'wheel').mockImplementation(never)
  vi.spyOn(page.keyboard, 'down').mockImplementation(never)
  const tool = (one: string) =>
    createAgentChromeTools(h.deps).find(({ definition }) => definition.name === one)!
  await expect(tool(name).execute({ tabId, ...args, timeoutMs: 30 }, {})).rejects.toThrow(
    'the page did not take the input within 1 s; completion unknown',
  )
  const next = await tool('evaluate').execute({ tabId, expression: '1', timeoutMs: 200 }, {})
  expect(next.isError).not.toBe(true)
})

it('a drag moves in ten steps and lets go at its end', async () => {
  const { h, page, tabId } = await setup()
  const mouse = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'mouse')!
  await mouse.execute({ tabId, action: 'drag', x: 0, y: 10, x2: 100, y2: 0 }, {})
  const [first, down, ...rest] = page.mouseCalls
  expect([first, down![0], rest.at(-1)![0]]).toEqual([['move', 0, 10], 'down', 'up'])
  expect(rest.slice(0, -1)).toHaveLength(10)
  expect(rest.at(-2)).toEqual(['move', 100, 0])
})

describe('a chord', () => {
  type Page = Awaited<ReturnType<typeof setup>>['page']
  const press = async (key: string, prepare?: (page: Page) => unknown, ref?: string) => {
    const { h, page, tabId, locator } = await setup()
    prepare?.(page)
    vi.spyOn(locator, 'press').mockRejectedValue(new Error('locator.press: Timeout'))
    const tool = createAgentChromeTools(h.deps).find((one) => one.definition.name === 'press_key')!
    const ended = tool.execute({ tabId, key, timeoutMs: 30, ...(ref ? { ref } : {}) }, {})
    return { page, failed: await ended.then(() => null, String) }
  }

  it.each([
    ['Control+A', ['Control down', 'A down', 'A up', 'Control up']],
    ['Control++', ['Control down', '+ down', '+ up', 'Control up']],
    ['+', ['+ down', '+ up']],
    ['Enter', ['Enter down', 'Enter up']],
  ])('%s goes down and up again, the last key first', async (key, calls) => {
    expect((await press(key)).page.keyCalls).toEqual(calls)
  })

  it('that hangs leaves nothing held, and its other keys unsent', async () => {
    const { page, failed } = await press('Control+Shift+A', (page) =>
      vi.spyOn(page.keyboard, 'down').mockImplementation(() => new Promise<never>(() => {})),
    )
    expect(failed).toContain('completion unknown')
    expect(page.keyCalls).toEqual(['Control up'])
  })

  it('with a key that does not exist leaves nothing held and says so', async () => {
    const { page, failed } = await press('Control+Nothing', (page) => {
      const { down } = page.keyboard
      vi.spyOn(page.keyboard, 'down').mockImplementation((key) =>
        key === 'Nothing' ? Promise.reject(new Error('Unknown key: "Nothing"')) : down(key),
      )
    })
    expect(failed).toContain('Unknown key: "Nothing"')
    expect(page.keyCalls).toEqual(['Control down', 'Nothing up', 'Control up'])
  })

  it('that an element never takes leaves nothing held either', async () => {
    const { page } = await press('Control+Shift+A', undefined, 'e1')
    expect(page.keyCalls).toEqual(['Shift up', 'Control up'])
  })
})

it('a click that fails after its checks passed says completion is unknown', async () => {
  const { tabId, locator, failure } = await setup()
  vi.spyOn(locator, 'click')
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('locator.click: Timeout 15000ms exceeded.'))
  expect(await failure('click', { tabId, ref: 'e1' })).toBe(
    'locator.click: Timeout 15000ms exceeded.; completion unknown',
  )
})
