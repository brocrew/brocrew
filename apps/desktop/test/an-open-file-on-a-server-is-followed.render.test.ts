import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useOpenDocument } from '../src/renderer/src/composables/useOpenDocument'
import type { Looked } from '../src/main/documents-here'
import { PersonDocuments } from '../src/main/runtime/person-documents'

const followed = vi.hoisted(() => ({
  now: (id: string): Promise<never> => Promise.reject(new Error(id)),
}))
vi.mock('../src/renderer/src/composables/usePersonDocuments', () => ({
  usePersonDocuments: () => ({ now: (id: string) => followed.now(id) }),
}))

const ID = 'doc_list'
const PATH = '/srv/bakery/list.md'

/** The file as it stands on the server, and what its agent has done there. */
let looked: Looked
let words: string
let mayRead: boolean
let events: number
let clock: number
const look = vi.fn(async () => [looked])
const read = vi.fn(async () =>
  typeof looked === 'string' || 'why' in looked
    ? looked
    : mayRead
      ? { ...looked, head: Buffer.from(words) }
      : { why: 'Permission denied' },
)
let documents: PersonDocuments

function write(text: string): void {
  words = text
  looked = { path: PATH, updatedAt: clock, bytes: text.length }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  vi.stubGlobal('document', {
    hidden: false,
    getSelection: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal('Element', class {})
  clock = 1_000_000
  events = 0
  mayRead = true
  look.mockClear()
  read.mockClear()
  write('200 cups')
  documents = new PersonDocuments({
    store: () => ({ find: () => ({ id: ID, path: PATH, connection: 'oven', title: 'List' }) }),
    server: () => ({ host: 'oven', name: 'Oven', files: { look, read } }),
    eventsOn: () => events,
    now: () => clock,
  } as never)
  followed.now = (id) => documents.now(id) as Promise<never>
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function opened() {
  const file = useOpenDocument({ read: (id) => documents.read(id) })
  await file.open(ID)
  const text = () => {
    const result = file.showing.value?.result
    return result?.ok ? result.text : null
  }
  /** What is said of the file at each of the window's next looks. */
  const next = async (looks: number) => {
    const said = []
    for (let one = 0; one < looks; one += 1) {
      clock += 2_000
      await vi.advanceTimersByTimeAsync(2_000)
      said.push(file.now.value?.is ?? null)
    }
    return said
  }
  return { ...file, text, next }
}

/** Until a file that was not there has been looked for once more. */
const moment = () => new Promise((done) => setTimeout(done, 700))

it('looks once more at once, so a file that is written anew is not called gone', async () => {
  const { now, text, next, close } = await opened()
  events = 1
  looked = 'gone'
  const said = await next(3)
  expect(look).toHaveBeenCalledTimes(1)
  write('240 cups')
  await moment()
  expect(look).toHaveBeenCalledTimes(2)
  expect([...said, now.value]).toEqual([null, null, null, null])
  expect(text()).toBe('240 cups')
  close()
})

it('asks soon again after a server that was away', async () => {
  const { next, close } = await opened()
  events = 1
  look.mockRejectedValueOnce(new Error('timed out'))
  expect((await next(3)).at(-1)).toBe('server-unavailable')
  expect((await next(3)).at(-1)).toBe(null)
  close()
})

it('says soon that a file is gone, and then asks no more often than for one that is there', async () => {
  const { now, text, next, close } = await opened()
  events = 1
  looked = 'gone'
  await next(3)
  await moment()
  expect(now.value?.is).toBe('gone')
  expect(text()).toBe('200 cups')
  look.mockClear()
  await next(25)
  expect(look).toHaveBeenCalledTimes(0)
  close()
})

it('says that a changed file can’t be read, reads it once for each look, and shows it when it may', async () => {
  const { text, next, close } = await opened()
  events = 1
  clock += 1_000
  write('240 cups')
  mayRead = false
  read.mockClear()
  expect((await next(3)).at(-1)).toBe('unreadable')
  expect(text()).toBe('200 cups')
  expect((await next(20)).every((one) => one === 'unreadable')).toBe(true)
  expect(read).toHaveBeenCalledTimes(1)
  mayRead = true
  events = 2
  expect((await next(4)).at(-1)).toBe(null)
  expect(text()).toBe('240 cups')
  close()
})

it('keeps what a later read heard over a look that was under way', async () => {
  await documents.read(ID)
  events = 1
  clock += 6_000
  const before = looked
  let answer: (found: Looked[]) => void = () => {}
  look.mockImplementationOnce(() => new Promise((done) => (answer = done)))
  const under = documents.now(ID)
  write('240 cups')
  const { as } = (await documents.read(ID)) as { as?: string }
  answer([before])
  expect(await under).toMatchObject({ ok: true, as })
  expect(await documents.now(ID)).toMatchObject({ ok: true, as })
})
