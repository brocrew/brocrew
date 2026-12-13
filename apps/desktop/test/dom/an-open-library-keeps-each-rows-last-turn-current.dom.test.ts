import { expect, it, vi } from 'vitest'
import type { LibraryPage, LibraryQuery } from '../../src/shared/runtime-ipc'
import { mount } from './harness'
import { entry, page } from './library-filter-fixture'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
} from './runtime-screen-fixture'

/**
 * While All conversations is open, a row's note about its last turn follows each turn that ends,
 * from what the notice carries: the list is not read again. Fictional conversations.
 */
const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const STOPPED = 'its last turn was stopped before it finished'

const rowsOf = () =>
  ['pages', 'index'].map((id) =>
    entry({
      id: `library-${id}`,
      recordId: `record-${id}`,
      provider: 'codex',
      providerSessionId: id,
      title: `Fictional ${id}`,
      preview: '',
      cwd: `/example/${id}`,
      origin: 'ours',
      readable: true,
      lastEnding: null,
    }),
  )

async function anOpenLibrary(
  listLibrary: (query: LibraryQuery) => Promise<LibraryPage>,
  run: (view: ReturnType<typeof mount>) => Promise<void>,
) {
  installRuntimeScreenFixture()
  try {
    window.api.runtime.listLibrary = listLibrary
    const view = mount(RuntimeScreen, {}, { width: 1280, height: 900 })
    view.q('rail-sessions').click()
    await expect.poll(() => view.all('library-read-library-pages')).toHaveLength(1)
    await run(view)
  } finally {
    disposeRuntimeScreenFixture()
  }
}

const noteOn = (view: ReturnType<typeof mount>, id: string) =>
  view.q(`library-read-library-${id}`).getAttribute('title')

it('updates the note of the conversation whose turn ended, without reading the list again', async () => {
  const entries = rowsOf()
  const listLibrary = vi.fn(async () => page({ entries, matched: entries.length }))
  await anOpenLibrary(listLibrary, async (view) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const reads = listLibrary.mock.calls.length
    expect(noteOn(view, 'pages')).toBeNull()

    changed({
      what: 'turn-endings',
      endings: [{ conversation: 'record-pages', ending: 'interrupted' }],
    })

    await expect.poll(() => noteOn(view, 'pages')).toBe(STOPPED)
    expect(noteOn(view, 'index')).toBeNull()

    // A later turn that completes takes the note's place.
    changed({
      what: 'turn-endings',
      endings: [{ conversation: 'record-pages', ending: 'completed' }],
    })
    await expect.poll(() => noteOn(view, 'pages')).not.toBe(STOPPED)

    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(listLibrary.mock.calls.length).toBe(reads)
  })
})

it('keeps a note that arrives while a read taken before it is still on its way', async () => {
  const entries = rowsOf()
  let answer: (() => void) | undefined
  const listLibrary = vi.fn(async ({ query }: LibraryQuery) => {
    const result = page({ entries, matched: entries.length })
    if (query === 'Fictional') await new Promise<void>((resolve) => (answer = resolve))
    return result
  })
  await anOpenLibrary(listLibrary, async (view) => {
    const search = view.host.querySelector<HTMLInputElement>('input[type="search"]')!
    search.value = 'Fictional'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await expect.poll(() => answer).toBeDefined()

    changed({
      what: 'turn-endings',
      endings: [{ conversation: 'record-pages', ending: 'interrupted' }],
    })
    answer!()

    await expect.poll(() => noteOn(view, 'pages')).toBe(STOPPED)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(noteOn(view, 'pages')).toBe(STOPPED)
  })
})
