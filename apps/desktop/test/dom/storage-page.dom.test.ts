import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, provide } from 'vue'
import StorageSection from '../../src/renderer/src/components/StorageSection.vue'
import StorageFolderRow from '../../src/renderer/src/components/StorageFolderRow.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import {
  STORAGE_PART_IDS,
  type CacheClearState,
  type CacheClearReply,
  type StorageBridge,
  type StorageOverview,
  type StorageDirectory,
} from '../../src/shared/storage'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'
import { deferred, settleTicks } from '../helpers/test-timing'
const overview: StorageOverview = {
  totalBytes: 8 * 1024 ** 3,
  freeBytes: 16 * 1024 ** 3,
  measuredAt: 1,
  partial: false,
  parts: STORAGE_PART_IDS.filter((id) => id !== 'other-workspaces' && id !== 'tool-caches').map(
    (id) => ({
      id,
      bytes: id === 'other-app-data' ? 0 : 1024 ** 3,
      partial: false,
    }),
  ),
}
const directory: StorageDirectory = {
  location: { part: 'workspace', segments: [] },
  entries: [{ name: 'sample-projects', bytes: 1024, isDirectory: true }],
  smallerCount: 3,
  smallerBytes: 2048,
  totalBytes: 3072,
  partial: false,
}
const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })
const rawCall = vi.fn()
function setup(
  over: Partial<StorageBridge> = {},
  injected = true,
  toolCaches?: StorageBridge['children'],
) {
  const bridge = {
    freeSpace: vi.fn(async () => overview.freeBytes),
    nearlyFull: async () => false,
    measure: vi.fn(async () => overview),
    children: vi.fn(async () => directory),
    reveal: vi.fn(async () => ({ ok: true as const })),
    clearCache: vi.fn<StorageBridge['clearCache']>(async () => ({
      ok: true,
      operation: { id: 1, status: 'complete' },
    })),
    watchCacheClear: vi.fn<StorageBridge['watchCacheClear']>((onState) => {
      onState(null)
      return () => {}
    }),
    pruneBackups: vi.fn(async () => ({ ok: true as const, removed: 1 })),
    ownFolders: vi.fn<StorageBridge['ownFolders']>(async () => ({ ok: true, folders: [] })),
    checkOwnFolders: vi.fn<StorageBridge['checkOwnFolders']>(async () => ({
      ok: true,
      unsaved: {},
    })),
    trashOwnFolders: vi.fn<StorageBridge['trashOwnFolders']>(async () => ({
      ok: true,
      stayed: {},
    })),
    ...over,
  } satisfies StorageBridge
  // The tool caches card reads its own location; these tests are about BroCrew's folders.
  const sectionBridge: StorageBridge = {
    ...bridge,
    children: (location) =>
      location.part === 'tool-caches'
        ? toolCaches
          ? toolCaches(location)
          : Promise.resolve({ ...directory, location, entries: [], smallerCount: 0, totalBytes: 0 })
        : bridge.children(location),
  }
  const wrongBridge = (): never => {
    rawCall()
    throw new Error('Storage must use the ancestor client')
  }
  Reflect.set(window, 'api', {
    storage: injected
      ? {
          freeSpace: wrongBridge,
          measure: wrongBridge,
          children: wrongBridge,
          reveal: wrongBridge,
          clearCache: wrongBridge,
          watchCacheClear: wrongBridge,
          pruneBackups: wrongBridge,
          ownFolders: wrongBridge,
        }
      : sectionBridge,
  })
  const client = desktopClient(
    // The section names providers from its client's catalogue; storage still comes only from it.
    () => ({ providerCatalogue: async () => PROVIDER_DESCRIPTORS }) as unknown as RuntimeBridge,
    () => undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => sectionBridge,
  )
  const owner = defineComponent({
    setup() {
      if (injected) provide(CLIENT_PROVIDERS, client)
      return () => h(StorageSection)
    },
  })
  const m = mount(owner, {}, { width: 1100, height: 1000 })
  return { m, bridge, sectionBridge }
}
function setupCache(over: Partial<StorageBridge> = {}) {
  let update!: (state: CacheClearState | null) => void
  const view = setup({
    ...over,
    watchCacheClear: (listener) => {
      update = listener
      return () => {}
    },
  })
  return { ...view, update: (state: CacheClearState | null) => update(state) }
}
function setupCacheRefresh(children: StorageBridge['children']) {
  let finishRefresh!: (value: StorageOverview) => void
  const refresh = new Promise<StorageOverview>((resolve) => {
    finishRefresh = resolve
  })
  const measure = vi
    .fn<StorageBridge['measure']>()
    .mockResolvedValueOnce(overview)
    .mockReturnValueOnce(refresh)
  return {
    ...setupCache({ measure, children }),
    measure,
    finishRefresh: (value: StorageOverview) => finishRefresh(value),
  }
}
afterEach(() => {
  unmountAll()
  expect(rawCall).not.toHaveBeenCalled()
  rawCall.mockClear()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})
it('keeps every size in one column, beside the rows that have a button', async () => {
  for (const width of [400, 900, 1400]) {
    await page.viewport(width, 800)
    const { m } = setup()
    await settle()
    const rights = (selector: string) =>
      [...m.host.querySelectorAll(selector)].map((el) =>
        Math.round(el.getBoundingClientRect().right),
      )
    const sizes = rights('.storage-size')
    const arrows = rights('.storage-row .drill-arrow')
    expect(sizes.length).toBeGreaterThan(2)
    expect(new Set(sizes).size).toBe(1)
    expect(new Set(arrows).size).toBe(1)
    expect(arrows[0]).toBeLessThanOrEqual(rights('.storage-parts')[0]!)
    unmountAll()
  }
})
it('shows available space while measuring and replaces it with the completed reading', async () => {
  const read = deferred<StorageOverview>()
  const start = performance.now()
  const { m, bridge, sectionBridge } = setup({
    freeSpace: vi.fn(async () => 12 * 1024 ** 3),
    measure: vi.fn(() => read.promise),
  })
  const mounted = performance.now() - start
  await settle()
  expect(m.all('storage-loading')).toHaveLength(1)
  expect(m.host.textContent).toContain('12.0 GiB free on this disk.')
  expect(m.host.textContent).not.toContain('BroCrew uses')
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(0)
  const useful = performance.now() - start
  read.resolve(overview)
  await settle()
  expect(bridge.freeSpace).toHaveBeenCalledTimes(1)
  expect(vi.mocked(bridge.freeSpace).mock.contexts[0]).toBe(sectionBridge)
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  expect(vi.mocked(bridge.measure).mock.contexts[0]).toBe(sectionBridge)
  expect(m.all('storage-loading')).toHaveLength(0)
  expect(m.host.textContent).toContain('8.0 GiB')
  expect(m.host.textContent).toContain('16.0 GiB free on this disk.')
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(10)
  expect(m.host.querySelector('[data-part="other-workspaces"]')).toBeNull()
  expect(m.host.querySelector('[data-part="other-app-data"]')).not.toBeNull()
  const complete = performance.now() - start
  console.info(
    `Storage deferred DOM: mount ${mounted.toFixed(1)} ms, useful ${useful.toFixed(1)} ms, complete ${complete.toFixed(1)} ms`,
  )
  const retention = m.q('storage-prune-backups') as HTMLButtonElement
  expect(retention.disabled).toBe(false)
  expect(m.host.textContent).not.toContain('coming soon')
})

it('uses the default desktop storage capability when there is no ancestor client', async () => {
  const free = deferred<number | null>()
  const { m, bridge } = setup(
    {
      freeSpace: vi.fn(() => free.promise),
      measure: vi.fn(async () => ({ ...overview, freeBytes: null, partial: true })),
    },
    false,
  )
  await settle()
  expect(bridge.freeSpace).toHaveBeenCalledTimes(1)
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  expect(bridge.watchCacheClear).toHaveBeenCalledTimes(1)
  expect(m.host.textContent).toMatch(/BroCrew uses at least\s*8\.0 GiB\./)
  expect(m.host.textContent).toContain('Free space unavailable.')
  free.resolve(12 * 1024 ** 3)
  await settle()
  expect(m.host.textContent).toMatch(/BroCrew uses at least\s*8\.0 GiB\./)
  expect(m.host.textContent).toContain('Free space unavailable.')
  expect(m.host.textContent).not.toContain('12.0 GiB free on this disk.')
})

it('waits for backup cleanup, refuses repeat clicks, and refreshes only on success', async () => {
  let finish!: (value: { ok: true; removed: number }) => void
  const { m, bridge } = setup({
    pruneBackups: vi.fn<StorageBridge['pruneBackups']>(
      () =>
        new Promise<{ ok: true; removed: number }>((resolve) => {
          finish = resolve
        }),
    ),
  })
  await settle()
  m.q('storage-prune-backups').click()
  await settle()
  expect((m.q('storage-prune-backups') as HTMLButtonElement).disabled).toBe(true)
  expect(bridge.pruneBackups).toHaveBeenCalledTimes(1)
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  finish({ ok: true, removed: 1 })
  await settle()
  expect(bridge.measure).toHaveBeenCalledTimes(2)
  vi.mocked(bridge.pruneBackups).mockResolvedValueOnce({ ok: false, error: 'unavailable' })
  m.q('storage-prune-backups').click()
  await settle()
  expect(bridge.measure).toHaveBeenCalledTimes(2)
  expect(m.q('storage-message').textContent).toContain('Storage could not be read.')
})
function withBackupBytes(bytes: number): StorageOverview {
  return {
    ...overview,
    parts: overview.parts.map((part) => (part.id === 'backups' ? { ...part, bytes } : part)),
  }
}
it('the Backups action says what it does before removing two of three copies', async () => {
  const measure = vi
    .fn<StorageBridge['measure']>()
    .mockResolvedValueOnce(withBackupBytes(3 * 1024 ** 3))
    .mockResolvedValueOnce(withBackupBytes(1024 ** 3))
    .mockResolvedValueOnce(withBackupBytes(1024 ** 3))
  const { m, bridge } = setup({
    measure,
    pruneBackups: vi.fn(async () => ({ ok: true as const, removed: 2 })),
  })
  await settle()
  const row = m.host.querySelector<HTMLElement>('[data-part="backups"]')!
  const prune = m.q('storage-prune-backups')
  const size = row.querySelector('.storage-size')
  expect(size?.textContent).toBe('3.0 GiB')
  expect(prune.textContent?.trim()).toBe('Remove old copies')
  expect(row.textContent).toContain(
    '“Remove old copies” permanently deletes copies no longer needed for recovery.',
  )
  prune.click()
  await settle()
  expect(bridge.pruneBackups).toHaveBeenCalledTimes(1)
  expect(size?.textContent).toBe('1.0 GiB')
  expect(m.q('storage-message').textContent).toContain('2.0 GiB freed.')
  vi.mocked(bridge.pruneBackups).mockResolvedValueOnce({ ok: true, removed: 0 })
  m.q('storage-prune-backups').click()
  await settle()
  expect(bridge.pruneBackups).toHaveBeenCalledTimes(2)
  expect(m.q('storage-message').textContent).toContain('No backups were removed.')
})
it('reports a backup removal without claiming space freed from a partial reading', async () => {
  const measure = vi
    .fn<StorageBridge['measure']>()
    .mockResolvedValueOnce({ ...withBackupBytes(1024 ** 3), partial: true })
    .mockResolvedValueOnce(withBackupBytes(2 * 1024 ** 3))
  const { m, bridge } = setup({ measure })
  await settle()
  m.q('storage-prune-backups').click()
  await settle()
  expect(bridge.pruneBackups).toHaveBeenCalledTimes(1)
  expect(m.host.textContent).not.toContain('No backups were removed.')
  expect(m.host.textContent).not.toContain('freed.')
})
it('says no backups were removed when cleanup reports zero, even if the size grew', async () => {
  const measure = vi
    .fn<StorageBridge['measure']>()
    .mockResolvedValueOnce(withBackupBytes(1024 ** 3))
    .mockResolvedValueOnce(withBackupBytes(2 * 1024 ** 3))
  const { m } = setup({
    measure,
    pruneBackups: vi.fn(async () => ({ ok: true as const, removed: 0 })),
  })
  await settle()
  m.q('storage-prune-backups').click()
  await settle()
  expect(m.q('storage-message').textContent).toContain('No backups were removed.')
})
it('keeps a partial backup reading in view instead of claiming what it cannot know', async () => {
  const measure = vi
    .fn<StorageBridge['measure']>()
    .mockResolvedValueOnce(withBackupBytes(3 * 1024 ** 3))
    .mockResolvedValueOnce({ ...withBackupBytes(3 * 1024 ** 3), partial: true })
  const { m } = setup({ measure })
  await settle()
  m.q('storage-prune-backups').click()
  await settle()
  expect(m.q('storage-measured').textContent).toContain('some sizes missing')
  expect(m.all('storage-message')).toHaveLength(0)
})
it('drills through typed locations, shows the smaller-item summary, and returns through the breadcrumb', async () => {
  const { m, bridge } = setup()
  await settle()
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  expect(bridge.children).toHaveBeenCalledWith({ part: 'workspace', segments: [] })
  expect(m.q('storage-smaller').textContent).toContain('3 smaller items')
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open sample-projects"]')!.click()
  await settle()
  expect(bridge.children).toHaveBeenLastCalledWith({
    part: 'workspace',
    segments: ['sample-projects'],
  })
  m.host.querySelector<HTMLButtonElement>('.storage-crumbs button')!.click()
  await settle()
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(10)
  expect(m.host.querySelector('[data-part="other-workspaces"]')).toBeNull()
  expect(m.host.querySelector('[data-part="other-app-data"]')).not.toBeNull()
})
it('marks a folder and its rows measured only in part', async () => {
  const { m } = setup({
    children: vi.fn(async (location) => ({
      location,
      entries: [
        { name: 'big-repo', bytes: 2048, isDirectory: true, partial: true as const },
        { name: 'notes', bytes: 1024, isDirectory: false },
      ],
      smallerCount: 0,
      smallerBytes: 0,
      totalBytes: 3072,
      partial: true,
      error: 'limit' as const,
    })),
  })
  await settle()
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  const rows = [...m.host.querySelectorAll('.drilled-row strong')].map((row) => row.textContent)
  expect(rows).toEqual(['At least 2.0 KiB', '1.0 KiB'])
  expect(m.host.querySelector('.drill-head span')!.textContent).toBe('At least 3.0 KiB')
  expect(m.q('storage-message').textContent).toBe('Measurement reached its limit.')
})
it('uses the OS reveal bridge and remeasures only after a successful cache clear', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
  const { m, bridge } = setup()
  await settle()
  const data = m.host.querySelector<HTMLAnchorElement>(
    'a[aria-label="Show in Explorer: BroCrew data folder"]',
  )!
  expect(data.textContent).toBe('Show in Explorer')
  data.click()
  await settle()
  expect(bridge.reveal).toHaveBeenCalledWith(undefined)
  m.q('storage-clear-cache').click()
  await settle()
  expect(bridge.clearCache).toHaveBeenCalledTimes(1)
  expect(bridge.measure).toHaveBeenCalledTimes(2)
  expect(m.q('storage-message').textContent).toBe('Cache cleared.')
})

it('reveals each storage row at its own typed location and reports a failed reveal', async () => {
  const failure = vi
    .fn<StorageBridge['reveal']>(async () => ({ ok: true }))
    .mockResolvedValueOnce({ ok: false, error: 'busy' })
  const { m } = setup({ reveal: failure }, true, async (location) => ({
    ...directory,
    location,
    entries: [{ name: 'npm', bytes: 2048, isDirectory: true }],
  }))
  await settle()
  m.host.querySelector<HTMLAnchorElement>('[data-part="workspace"] .storage-open')!.click()
  await settle()
  expect(m.q('storage-message').textContent).toBe('Storage is busy. Try again in a moment.')
  m.host.querySelector<HTMLElement>('details.largest-folders summary')!.click()
  await settle()
  m.host.querySelector<HTMLAnchorElement>('details.largest-folders .folder-row a')!.click()
  m.q('storage-tool-caches').querySelector<HTMLAnchorElement>('.folder-row a')!.click()
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  failure.mockRejectedValueOnce(new Error('Finder could not be reached.'))
  m.host.querySelector<HTMLAnchorElement>('.drilled-row .storage-open')!.click()
  await settle()
  expect(failure.mock.calls).toEqual([
    [{ part: 'workspace', segments: [] }],
    [{ part: 'workspace', segments: ['sample-projects'] }],
    [{ part: 'tool-caches', segments: ['npm'] }],
    [{ part: 'workspace', segments: ['sample-projects'] }],
  ])
  expect(m.q('storage-message').textContent).toBe('Finder could not be reached.')
})

it('keeps an unavailable or partial measurement honest and reports cache refusal', async () => {
  const read = deferred<StorageOverview>()
  const { m, bridge } = setup({
    freeSpace: vi
      .fn<StorageBridge['freeSpace']>()
      .mockRejectedValue(new Error('Free space read failed')),
    measure: vi.fn(() => read.promise),
    clearCache: vi.fn(async () => ({ ok: false as const, error: 'busy' as const })),
  })
  await settle()
  expect(m.all('storage-loading')).toHaveLength(1)
  expect(m.host.textContent).toContain('Free space unavailable.')
  expect(m.host.textContent).not.toContain('BroCrew uses')
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(0)
  read.resolve({
    ...overview,
    totalBytes: overview.totalBytes - 1024 ** 3,
    partial: true,
    parts: overview.parts.map((part) =>
      part.id === 'workspace' ? { ...part, bytes: null, partial: true } : part,
    ),
  })
  await settle()
  expect(m.all('storage-loading')).toHaveLength(0)
  expect(m.host.textContent).toMatch(/BroCrew uses at least\s*7\.0 GiB\./)
  expect(m.host.textContent).toContain('16.0 GiB free on this disk.')
  expect(m.host.textContent).not.toContain('Free space unavailable.')
  expect(m.host.textContent).toContain('Unavailable')
  expect(m.q('storage-measured').textContent).toMatch(/Measured .+ · some sizes missing/)
  m.q('storage-clear-cache').click()
  await settle()
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  expect(m.q('storage-message').textContent).toContain('Storage is busy')
})
it('discards a stale child reply after returning to the overview', async () => {
  let finish!: (value: StorageDirectory) => void
  const pending = new Promise<StorageDirectory>((resolve) => (finish = resolve))
  const { m } = setup({ children: vi.fn(() => pending) })
  await settle()
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await nextTick()
  m.host.querySelector<HTMLButtonElement>('.storage-crumbs button')!.click()
  await settle()
  finish(directory)
  await settle()
  expect(m.all('storage-directory')).toHaveLength(0)
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(10)
  expect(m.host.querySelector('[data-part="other-workspaces"]')).toBeNull()
  expect(m.host.querySelector('[data-part="other-app-data"]')).not.toBeNull()
})

it('names attachments honestly and shows links without a size or follow action', async () => {
  const linkDirectory: StorageDirectory = {
    ...directory,
    entries: [{ name: 'sample-link', bytes: null, isDirectory: false, isLink: true }],
    smallerCount: 0,
  }
  const { m, bridge } = setup({ children: vi.fn(async () => linkDirectory) })
  await settle()
  expect(m.host.textContent).toContain('Attachments')
  expect(m.host.textContent).toContain('Files kept from your conversations')
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  const row = m.host.querySelector<HTMLElement>('.drilled-row')!
  expect(row.textContent).toContain('sample-link')
  expect(row.textContent).toContain('Link')
  expect(row.textContent).not.toContain('B')
  expect(row.querySelectorAll('a,button')).toHaveLength(0)
  expect(bridge.reveal).not.toHaveBeenCalled()
})

it('keeps pending cache work busy and applies real completion once despite an older invoke reply', async () => {
  let update!: (state: CacheClearState | null) => void
  let reply!: (value: CacheClearReply) => void
  const unsub = vi.fn()
  const { m, bridge } = setup({
    watchCacheClear: (listener) => {
      update = listener
      return unsub
    },
    clearCache: vi.fn(
      () =>
        new Promise<CacheClearReply>((resolve) => {
          reply = resolve
        }),
    ),
  })
  await settle()
  m.q('storage-clear-cache').click()
  update({ id: 1, status: 'pending' })
  await settle()
  expect(m.q('storage-message').textContent).toBe('Still clearing cache…')
  expect((m.q('storage-prune-backups') as HTMLButtonElement).disabled).toBe(true)
  expect((m.q('storage-clear-cache') as HTMLButtonElement).disabled).toBe(true)
  expect(bridge.clearCache).toHaveBeenCalledTimes(1)
  expect(bridge.pruneBackups).not.toHaveBeenCalled()
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  update({ id: 1, status: 'complete' })
  await settle()
  reply({ ok: true, operation: { id: 1, status: 'pending' } })
  update({ id: 1, status: 'complete' })
  update({ id: 1, status: 'clearing' })
  await settle()
  expect(m.q('storage-message').textContent).toBe('Cache cleared.')
  expect(bridge.measure).toHaveBeenCalledTimes(2)
  expect((m.q('storage-clear-cache') as HTMLButtonElement).disabled).toBe(false)
  m.unmount()
  expect(unsub).toHaveBeenCalledTimes(1)
})

it('opens a folder while a cache clear runs', async () => {
  let update!: (state: CacheClearState | null) => void
  const { m, bridge } = setup({
    watchCacheClear: (listener) => {
      update = listener
      return () => {}
    },
    clearCache: vi.fn(() => new Promise<CacheClearReply>(() => {})),
  })
  await settle()
  m.q('storage-clear-cache').click()
  update({ id: 1, status: 'clearing' })
  await settle()
  expect(m.q('storage-message').textContent).toBe('Clearing cache…')
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  expect(bridge.children).toHaveBeenCalledWith({ part: 'workspace', segments: [] })
  expect(m.all('storage-directory')).toHaveLength(1)
})

it('shows retained pending and late failure on reopening without applying events to an unmounted Settings page', async () => {
  const oldFree = deferred<number | null>()
  const oldOverview = deferred<StorageOverview>()
  let current: CacheClearState = { id: 7, status: 'pending' }
  const listeners = new Set<(state: CacheClearState | null) => void>()
  const watch: StorageBridge['watchCacheClear'] = (listener) => {
    listeners.add(listener)
    listener(current)
    return () => {
      listeners.delete(listener)
    }
  }
  const first = setup({
    watchCacheClear: watch,
    freeSpace: vi.fn(() => oldFree.promise),
    measure: vi.fn(() => oldOverview.promise),
  })
  await settle()
  expect(first.m.q('storage-message').textContent).toBe('Still clearing cache…')
  first.m.unmount()
  expect(listeners.size).toBe(0)
  current = { id: 7, status: 'failed', error: 'unavailable' }
  const reopened = setup({
    watchCacheClear: watch,
    measure: vi.fn(async () => ({ ...overview, freeBytes: 24 * 1024 ** 3, partial: true })),
  })
  await settle()
  expect(reopened.m.host.textContent).toContain('24.0 GiB free on this disk.')
  oldFree.resolve(12 * 1024 ** 3)
  oldOverview.resolve(overview)
  await settle()
  expect(first.m.host.textContent).toBe('')
  expect(reopened.m.host.textContent).toContain('24.0 GiB free on this disk.')
  expect(reopened.m.host.textContent).toMatch(/BroCrew uses at least\s*8\.0 GiB\./)
  expect(reopened.m.q('storage-message').textContent).toContain('Storage could not be read.')
  expect((reopened.m.q('storage-clear-cache') as HTMLButtonElement).disabled).toBe(false)
  expect(reopened.bridge.clearCache).not.toHaveBeenCalled()
  expect(reopened.bridge.measure).toHaveBeenCalledTimes(1)
  expect(first.bridge.measure).toHaveBeenCalledTimes(1)
})

it('does not let a delayed old cache snapshot or unmounted completion overwrite a newer operation', async () => {
  const { m, bridge, update } = setupCache()
  await settle()
  update({ id: 2, status: 'pending' })
  update({ id: 1, status: 'failed', error: 'unavailable' })
  update(null)
  await settle()
  expect(m.q('storage-message').textContent).toBe('Still clearing cache…')
  m.unmount()
  update({ id: 2, status: 'complete' })
  await settle()
  expect(bridge.measure).toHaveBeenCalledTimes(1)
})

it('reports a real rejection after the pending invoke has returned without measuring or leaving buttons busy', async () => {
  const { m, bridge, update } = setupCache({
    clearCache: vi.fn<StorageBridge['clearCache']>(async () => ({
      ok: true,
      operation: { id: 1, status: 'pending' },
    })),
  })
  await settle()
  m.q('storage-clear-cache').click()
  await settle()
  expect(m.q('storage-message').textContent).toBe('Still clearing cache…')
  update({ id: 1, status: 'failed', error: 'unavailable' })
  await settle()
  expect(m.q('storage-message').textContent).toContain('Storage could not be read.')
  expect(m.host.textContent).not.toContain('Cache cleared.')
  expect(bridge.measure).toHaveBeenCalledTimes(1)
  expect((m.q('storage-clear-cache') as HTMLButtonElement).disabled).toBe(false)
})

it.each(['missing', 'complete'] as const)(
  'keeps a rejected cache remeasurement visible when the earlier overview is %s',
  async (earlier) => {
    let finishInitial!: (value: StorageOverview) => void
    let rejectRefresh!: (error: Error) => void
    const initial = new Promise<StorageOverview>((resolve) => {
      finishInitial = resolve
    })
    const refresh = new Promise<StorageOverview>((_resolve, reject) => {
      rejectRefresh = reject
    })
    if (earlier === 'complete') finishInitial(overview)
    const measure = vi
      .fn<StorageBridge['measure']>()
      .mockReturnValueOnce(initial)
      .mockReturnValueOnce(refresh)
    const { m, update } = setupCache({
      measure,
    })
    await settle()
    update({ id: 1, status: 'complete' })
    rejectRefresh(new Error('Cache remeasurement failed'))
    await settle()
    expect(m.q('storage-message').textContent).toContain('Cache remeasurement failed')
    expect(m.host.textContent).not.toContain('Cache cleared.')
    finishInitial(overview)
    await settle()
    expect(m.q('storage-message').textContent).toContain('Cache remeasurement failed')
    expect(m.host.textContent).not.toContain('Cache cleared.')
    expect(measure).toHaveBeenCalledTimes(2)
  },
)

it('does not announce cache success after a newer directory request supersedes its refresh', async () => {
  const { m, bridge, update, measure, finishRefresh } = setupCacheRefresh(
    vi.fn(async () => ({ ...directory, partial: true, error: 'invalid-location' as const })),
  )
  await settle()
  update({ id: 1, status: 'pending' })
  await nextTick()
  expect(m.q('storage-message').textContent).toBe('Still clearing cache…')
  update({ id: 1, status: 'complete' })
  await nextTick()
  const drill = m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!
  expect(drill.disabled).toBe(false)
  drill.click()
  await settle()
  expect(bridge.children).toHaveBeenCalledWith({ part: 'workspace', segments: [] })
  expect(m.q('storage-message').textContent).toContain('This folder is no longer available.')
  finishRefresh(overview)
  await settle()
  expect(m.all('storage-directory')).toHaveLength(1)
  expect(m.q('storage-message').textContent).toContain('This folder is no longer available.')
  expect(m.host.textContent).not.toContain('Cache cleared.')
  expect(measure).toHaveBeenCalledTimes(2)
})

it.each(['partial', 'rejection'] as const)(
  'shows a later largest-folders %s instead of retaining cache success',
  async (outcome) => {
    const children = vi.fn<StorageBridge['children']>()
    if (outcome === 'partial') children.mockResolvedValue({ ...directory, partial: true })
    else children.mockRejectedValue(new Error('Folder measurement failed'))
    const { m, bridge } = setup({ children })
    await settle()
    m.q('storage-clear-cache').click()
    await settle()
    expect(m.q('storage-message').textContent).toBe('Cache cleared.')
    m.host.querySelector<HTMLElement>('details.largest-folders summary')!.click()
    await settle()
    expect(children).toHaveBeenCalledTimes(1)
    expect(m.q('storage-message').textContent).toContain(
      outcome === 'partial' ? 'Some sizes could not be measured.' : 'Folder measurement failed',
    )
    expect(m.host.textContent).not.toContain('Cache cleared.')
    expect(bridge.measure).toHaveBeenCalledTimes(2)
  },
)

it('does not overwrite a folder error that arrives while the accepted cache refresh is still pending', async () => {
  const { m, bridge, update, measure, finishRefresh } = setupCacheRefresh(
    vi.fn(async () => ({ ...directory, partial: true })),
  )
  await settle()
  update({ id: 1, status: 'complete' })
  await nextTick()
  m.host.querySelector<HTMLElement>('details.largest-folders summary')!.click()
  await settle()
  expect(m.q('storage-message').textContent).toBe('Some sizes could not be measured.')
  finishRefresh(overview)
  await settle()
  expect(bridge.children).toHaveBeenCalledTimes(1)
  expect(m.q('storage-message').textContent).toBe('Some sizes could not be measured.')
  expect(m.host.textContent).not.toContain('Cache cleared.')
  expect(measure).toHaveBeenCalledTimes(2)
})

it.each([
  ['refused', async () => Promise.reject(new Error('The worker stopped.')), 'The worker stopped.'],
  [
    'unreadable',
    async (location: StorageDirectory['location']) => ({
      ...directory,
      location,
      entries: [],
      error: 'unavailable' as const,
    }),
    'Storage could not be read. Try again.',
  ],
  [
    'stopped at its limit with nothing read',
    async (location: StorageDirectory['location']) => ({
      ...directory,
      location,
      entries: [],
      error: 'limit' as const,
    }),
    'Measurement reached its limit.',
  ],
])(
  'says so when the tool caches read is %s, instead of looking like no tools',
  async (_how, answer, words) => {
    const { m } = setup({}, true, answer as StorageBridge['children'])
    await settle()
    expect(m.all('storage-tool-caches')).toHaveLength(0)
    expect(m.q('storage-message').textContent).toContain(words)
    expect(m.all('storage-loading')).toHaveLength(0)
  },
)

it('says it is still measuring until the tool caches are there, and nothing moves when they come', async () => {
  const caches = deferred<StorageDirectory>()
  const { m } = setup({}, true, () => caches.promise)
  await settle()
  expect(m.host.textContent).toContain('BroCrew uses 8.0 GiB.')
  expect(m.host.querySelectorAll('[data-part]')).toHaveLength(10)
  expect(m.q('storage-loading').textContent).toContain('Measuring storage…')
  expect(m.q('storage-clear-cache').hasAttribute('disabled')).toBe(false)

  // An opened folder is complete by itself.
  m.host.querySelector<HTMLButtonElement>('button[aria-label="Open Workspace"]')!.click()
  await settle()
  expect(m.all('storage-directory')).toHaveLength(1)
  expect(m.all('storage-loading')).toHaveLength(0)
  m.host.querySelector<HTMLButtonElement>('.storage-crumbs button')!.click()
  await settle()
  expect(m.all('storage-loading')).toHaveLength(1)
  expect(m.all('storage-measured')).toHaveLength(0)
  const top = () => m.host.querySelector('.storage-overview')!.getBoundingClientRect().top
  const before = top()

  caches.resolve({ ...directory, entries: [{ name: 'npm', bytes: 2048, isDirectory: true }] })
  await settle()
  expect(m.q('storage-tool-caches').textContent).toContain('npm')
  expect(m.all('storage-loading')).toHaveLength(0)
  expect(m.all('storage-measured')).toHaveLength(1)
  expect(top()).toBe(before)
})

it('draws the largest folders and the tool caches with the one folder row', async () => {
  const { m } = setup({}, true, async (location) => ({
    ...directory,
    location,
    entries: [{ name: 'npm', bytes: 2048, isDirectory: true }],
  }))
  await settle()
  m.host.querySelector<HTMLElement>('details.largest-folders summary')!.click()
  await settle()
  const rows = [...m.host.querySelectorAll('.folder-row')]
  const owner = (row: Element) =>
    (row as Element & { __vueParentComponent?: { type: unknown } }).__vueParentComponent?.type
  expect(rows.map((row) => row.textContent?.includes('npm'))).toContain(true)
  expect(rows.map((row) => row.textContent?.includes('sample-projects'))).toContain(true)
  expect(rows.every((row) => owner(row) === StorageFolderRow)).toBe(true)
})

it('says in a few words that temporary files were kept, and which', async () => {
  const { m } = setup({
    measure: async () => ({
      ...overview,
      parts: overview.parts.map((part) => (part.id === 'temp-files' ? { ...part, kept: 2 } : part)),
    }),
    children: async (location) => ({
      ...directory,
      location,
      entries: [
        { name: 'copy', bytes: 2048, isDirectory: true, kept: 'unsaved' },
        { name: 'broken', bytes: 1024, isDirectory: true, kept: 'unsure' },
        { name: 'today', bytes: 512, isDirectory: true },
      ],
    }),
  })
  await settle()
  const said = [...m.host.querySelectorAll('[data-cy="storage-kept"]')]
  expect(said.map((one) => one.textContent)).toEqual(['2 kept: unsaved work'])
  expect(said[0]!.closest('[data-part]')?.getAttribute('data-part')).toBe('temp-files')
  m.host.querySelector<HTMLButtonElement>('[aria-label="Open Temporary files"]')!.click()
  await settle()
  expect(
    [...m.host.querySelectorAll('.drilled-row')].map(
      (row) => row.querySelector('[data-cy="storage-entry-kept"]')?.textContent ?? null,
    ),
  ).toEqual(['Has unsaved work', 'May have unsaved work', null])
})
