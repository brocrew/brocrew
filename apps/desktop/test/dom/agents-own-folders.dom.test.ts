import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import StorageSection from '../../src/renderer/src/components/StorageSection.vue'
import type { AgentOwnFolder, KeptWhy, StorageBridge } from '../../src/shared/storage'
import { mount, unmountAll } from './harness'
import { deferred, settleTicks } from '../helpers/test-timing'
import { emptyStorageOperations } from './storage-bridge-parts'

const GiB = 1024 ** 3
const DAY = 86_400_000
const folder = (
  name: string,
  size: number,
  over: Partial<AgentOwnFolder> = {},
): AgentOwnFolder => ({
  id: `/data/${name}`,
  name,
  location: { part: 'workspace', segments: ['provider-homes', 'default', 'ada', name] },
  profile: 'ada',
  conversations: [],
  bytes: size * GiB,
  partial: false,
  changedAt: Date.now() - 21 * DAY,
  ...over,
})
let bridge: StorageBridge
let host: HTMLElement
const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })
const at = <T extends HTMLElement>(cy: string): T | null =>
  document.querySelector<T>(`[data-cy="${cy}"]`)
const words = (cy: string): string => at(cy)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const rows = (): string[] =>
  [...document.querySelectorAll('[data-cy="own-folder"]')].map((row) =>
    row.textContent!.replace(/\s+/g, ' ').trim(),
  )
const tick = async (name: string): Promise<void> => {
  document.getElementById(`own-folder-/data/${name}`)!.click()
  await settle()
}
const press = async (cy: string): Promise<void> => {
  at(cy)!.click()
  await settle()
}
async function draw(folders: readonly AgentOwnFolder[], over: Partial<StorageBridge> = {}) {
  bridge = {
    ...emptyStorageOperations,
    freeSpace: async () => 3 * GiB,
    nearlyFull: async () => false,
    measure: vi.fn(async () => ({
      totalBytes: 90 * GiB,
      freeBytes: 3 * GiB,
      measuredAt: Date.now(),
      parts: [{ id: 'workspace' as const, bytes: 90 * GiB, partial: false }],
      partial: false,
    })),
    clearCache: async () => ({ ok: true, operation: { id: 1, status: 'complete' } }),
    watchCacheClear: () => () => {},
    ownFolders: vi.fn(async () => ({ ok: true as const, folders })),
    checkOwnFolders: vi.fn(async (ids: readonly string[]) => ({
      ok: true as const,
      unsaved: Object.fromEntries(ids.map((id) => [id, null])),
    })),
    trashOwnFolders: vi.fn(async (ids: readonly string[]) => ({
      ok: true as const,
      stayed: Object.fromEntries(ids.map((id) => [id, null])),
    })),
    ...over,
  }
  Reflect.set(window, 'api', {
    storage: bridge,
    runtime: {
      providerCatalogue: async () => [],
      agentIdentities: async () => ({ identities: [{ slug: 'ada', displayName: 'Ada' }] }),
      readConversationIdentities: async ({ sessionIds }: { sessionIds: readonly string[] }) =>
        sessionIds.map((conversation) => ({ conversation, address: 'W1', title: 'Shop app' })),
    },
  })
  host = mount({ render: () => h(StorageSection) }, {}, { width: 1100, height: 1400 }).host
  await settle()
}
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

it('adds one line with a button to Storage, and nothing where agents left no folder', async () => {
  await draw([folder('downloads', 10), folder('work', 5)])
  expect(words('own-folders')).toBe('Agents’ own folders hold 15.0 GiB.Choose what to delete')
  expect(bridge.checkOwnFolders).not.toHaveBeenCalled()
  unmountAll()
  await draw([])
  expect(at('own-folders')).toBeNull()
})

it('lists ten folders with whose they are and when they changed, with nothing ticked', async () => {
  const many = Array.from({ length: 12 }, (_, nth) => folder(`folder-${nth}`, 20 - nth))
  many[0] = folder('shop-app-builds', 30, {
    conversations: ['one', 'two'],
    changedAt: Date.now() - 36 * DAY,
  })
  await draw(many)
  await press('own-folders-open')
  expect(rows()).toHaveLength(10)
  expect(rows()[0]).toMatch(
    /^shop-app-builds ?Ada · Shop app and 1 more · changed 5 weeks ago ?30\.0 GiB ?Show/,
  )
  expect(rows()[1]).toContain('Ada · changed 3 weeks ago')
  expect(host.textContent).toContain('These may hold results you want. Look before you delete.')
  expect(host.textContent).toContain(
    'Not listed: loose files, open conversations’ own folders, and copies of a provider’s folder.',
  )
  expect(host.querySelectorAll('input:checked')).toHaveLength(0)
  expect(words('own-folders-picked')).toBe('Nothing chosen')
  expect(at<HTMLButtonElement>('own-folders-move')!.disabled).toBe(true)
  expect(at('own-folders-more')!.parentElement!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
    'Show 2 more of 2, 19.0 GiB',
  )
  await press('own-folders-more')
  expect(rows()).toHaveLength(12)
  expect(vi.mocked(bridge.checkOwnFolders).mock.calls.map(([ids]) => ids.length)).toEqual([10, 2])
})

it('lets nothing go before the look for unsaved work has answered', async () => {
  const answer = deferred<{ ok: true; unsaved: Record<string, KeptWhy | null> }>()
  await draw([folder('copy', 3)], { checkOwnFolders: () => answer.promise })
  await press('own-folders-open')
  await tick('copy')
  expect(words('own-folders-picked')).toBe('Checking for unsaved work…')
  expect(at<HTMLButtonElement>('own-folders-move')!.disabled).toBe(true)
  answer.resolve({ ok: true, unsaved: { '/data/copy': 'unsaved' } })
  await settle()
  expect(words('own-folder-unsaved')).toBe('Has unsaved work')
  expect(words('own-folders-picked')).toBe('1 folder, 3.0 GiB')
  expect(at<HTMLButtonElement>('own-folders-move')!.disabled).toBe(false)
})

it('marks a folder nobody could ask Git about, rather than leaving it without a word', async () => {
  await draw([folder('copy', 3)], { checkOwnFolders: async () => ({ ok: false, error: 'limit' }) })
  await press('own-folders-open')
  expect(words('own-folder-unsaved')).toBe('May have unsaved work')
})

it('asks once, names what may still be wanted, and moves nothing on Cancel', async () => {
  await draw(
    [folder('copy', 4), folder('work', 3, { changedAt: Date.now() }), folder('downloads', 2)],
    {
      checkOwnFolders: async (ids) => ({
        ok: true,
        unsaved: Object.fromEntries(ids.map((id) => [id, id.endsWith('copy') ? 'unsaved' : null])),
      }),
    },
  )
  await press('own-folders-open')
  for (const name of ['copy', 'work', 'downloads']) await tick(name)
  await press('own-folders-move')
  expect(words('trash-folders')).toMatch(
    /Move 3 folders to the (Trash|Recycle Bin)\?.*9\.0 GiB\. The space is free once you empty the (Trash|Recycle Bin)\..*Has unsaved work: copy.*Changed today: work/,
  )
  expect(words('trash-folders')).not.toContain('downloads')
  ;[...at('trash-folders')!.querySelectorAll('button')]
    .find((button) => button.textContent === 'Cancel')!
    .click()
  await settle()
  expect(at('trash-folders')).toBeNull()
  expect(bridge.trashOwnFolders).not.toHaveBeenCalled()
})

it('says what went and how the space comes free, and what stayed and why', async () => {
  await draw([folder('one', 4), folder('two', 3), folder('three', 2)], {
    trashOwnFolders: vi.fn(async (ids: readonly string[]) => ({
      ok: true as const,
      stayed: Object.fromEntries(
        ids.map((id) => [id, id.endsWith('two') ? 'in-use' : null] as const),
      ),
    })),
  })
  await press('own-folders-open')
  await tick('one')
  await tick('two')
  await press('own-folders-move')
  await press('trash-folders-confirm')
  expect(bridge.trashOwnFolders).toHaveBeenCalledWith(['/data/one', '/data/two'])
  expect(words('storage-message')).toMatch(
    /^1 folder is in the (Trash|Recycle Bin)\. Empty it to free 4\.0 GiB\.$/,
  )
  expect(rows().map((row) => row.split(' ')[0]!.replace(/(Ada|In).*/, ''))).toEqual([
    'two',
    'three',
  ])
  expect(words('own-folder-stayed')).toBe('In use. Close what uses it and try again.')
  expect(words('own-folders-picked')).toBe('1 folder, 3.0 GiB')
  expect(words('own-folders')).toContain('Agents’ own folders hold 5.0 GiB.')
  expect(bridge.ownFolders).toHaveBeenCalledTimes(1)
})

it('reads a folder anew that changed since it was listed', async () => {
  const lists = [[folder('one', 4)], [folder('one', 6, { changedAt: Date.now() })]]
  await draw([], {
    ownFolders: vi.fn(async () => ({ ok: true as const, folders: lists.shift()! })),
    trashOwnFolders: async (ids) => ({ ok: true, stayed: { [ids[0]!]: 'changed' } }),
  })
  await press('own-folders-open')
  await tick('one')
  await press('own-folders-move')
  await press('trash-folders-confirm')
  expect(words('own-folder-stayed')).toBe('Changed just now. Look again.')
  expect(words('own-folders-picked')).toBe('1 folder, 6.0 GiB')
  expect(bridge.checkOwnFolders).toHaveBeenCalledTimes(2)
})

it('keeps a picked folder in view when a new reading puts it far down', async () => {
  const many = Array.from({ length: 12 }, (_, nth) => folder(`folder-${nth}`, 20 - nth))
  const lists = [
    [folder('picked', 30), ...many],
    [...many, folder('picked', 1)],
  ]
  await draw([], {
    ownFolders: vi.fn(async () => ({ ok: true as const, folders: lists.shift()! })),
    trashOwnFolders: async (ids) => ({ ok: true, stayed: { [ids[0]!]: 'changed' } }),
  })
  await press('own-folders-open')
  await tick('picked')
  await press('own-folders-move')
  await press('trash-folders-confirm')
  expect(rows().at(-1)).toContain('picked')
  expect(words('own-folders-picked')).toBe('1 folder, 1.0 GiB')
})

it('goes on when the person leaves the page, and says afterwards what went', async () => {
  const answer = deferred<Awaited<ReturnType<StorageBridge['trashOwnFolders']>>>()
  const both = [folder('one', 4), folder('two', 3)]
  await draw(both, { trashOwnFolders: () => answer.promise })
  await press('own-folders-open')
  await tick('one')
  await press('own-folders-move')
  await press('trash-folders-confirm')
  unmountAll()

  const lists = [both, [both[1]!]]
  await draw([], {
    ownFolders: vi.fn(async () => ({ ok: true as const, folders: lists.shift()! })),
  })
  await press('own-folders-open')
  expect(words('own-folders-picked')).toMatch(/^Moving to the (Trash|Recycle Bin)…$/)
  expect(at<HTMLButtonElement>('own-folders-move')!.disabled).toBe(true)
  answer.resolve({ ok: true, stayed: { '/data/one': null } })
  await settle()
  expect(words('storage-message')).toMatch(/^1 folder is in the .*Empty it to free 4\.0 GiB\.$/)
  expect(rows()).toHaveLength(1)
  expect(words('own-folders-picked')).toBe('Nothing chosen')
})

it('says what went also when nobody was on the page at the end', async () => {
  const answer = deferred<Awaited<ReturnType<StorageBridge['trashOwnFolders']>>>()
  await draw([folder('one', 4), folder('two', 3)], { trashOwnFolders: () => answer.promise })
  await press('own-folders-open')
  await tick('one')
  await press('own-folders-move')
  await press('trash-folders-confirm')
  unmountAll()
  answer.resolve({ ok: true, stayed: { '/data/one': null } })
  await settle()
  await draw([folder('two', 3)])
  expect(words('storage-message')).toMatch(/^1 folder is in the /)
  unmountAll()
  await draw([folder('two', 3)])
  expect(at('storage-message')).toBeNull()
})
