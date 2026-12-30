import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import FilesLibrary, {
  type ConversationFolder,
} from '../../src/renderer/src/components/FilesLibrary.vue'
import FilesLibraryPreview from '../../src/renderer/src/components/FilesLibraryPreview.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import {
  createFilesLibrary,
  type FilesLibraryController,
  type LibraryApi,
} from '../../src/renderer/src/composables/useFilesLibrary'
import { filesLibraryReplies } from '../fixtures/files-library-replies'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import {
  libraryUnavailable,
  type FilesLibraryResult,
  type LibraryKeep,
} from '../../src/shared/files-library'
import type { MessagePathTarget, ResourceReading } from '../../src/shared/runtime-ipc'
import { readLocalTimeFrom, type LocalZone } from '../../src/shared/local-time'
import { META, expandAgentCards, mount, paneProps, record, unmountAll } from './harness'
import { assertClippedButTold, assertDrawn, drawnReady } from './drawn'

// Every negative below is paired with a reading of the same surface.
afterEach(() => {
  unmountAll()
  readLocalTimeFrom(() => null)
  screenFacts().update({ treeFiles: null, cardFiles: null })
})
function stage(dense = false, over?: LibraryApi, folder?: ConversationFolder) {
  const fixture = filesLibraryReplies(dense)
  const selected = ref('brobot'),
    titles = ref<Record<string, string>>({ brobot: 'CODEX interim', promo: 'Promotion' }),
    workspace = ref('fictional-workspace')
  let library!: FilesLibraryController
  const readResource = vi.fn(async (resourceId: string): Promise<ResourceReading> => {
    const keep = fixture.keeps.find((one) => one.resourceId === resourceId)!
    return {
      ok: true,
      resourceId,
      form: keep.form ?? 'markdown',
      name: keep.name,
      path: '/fictional/kept/file',
      bytes: keep.bytes,
      text:
        keep.form === 'image'
          ? null
          : '# Fictional document\n\nSafe text for the actual component check.',
    }
  })
  const component = defineComponent({
    setup() {
      library = createFilesLibrary({
        read: over ?? fixture.read,
        selected: () => selected.value,
        conversationName: (id) => titles.value[id]!,
        workspace: () => workspace.value,
      })
      return () =>
        h(
          'div',
          { style: 'display:flex;flex:1;min-width:0;min-height:0;background:var(--panel)' },
          [
            h(IconSprite),
            h(FilesLibrary, { controller: library, folder }),
            h(FilesLibraryPreview, { library, workspace: workspace.value, read: readResource }),
          ],
        )
    },
  })
  return {
    component,
    fixture,
    selected,
    titles,
    workspace,
    readResource,
    get library() {
      return library
    },
  }
}
const text = (element: Element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
async function ready(
  dense = false,
  width = 1180,
  height = 880,
  over?: LibraryApi,
  folder?: ConversationFolder,
) {
  await page.viewport(width, height)
  const s = stage(dense, over, folder),
    m = mount(s.component, {}, { width, height })
  await vi.waitFor(() => expect(m.all('files-count')).toHaveLength(1))
  await drawnReady()
  return { s, m }
}

it('uses the same kept-file row in the transcript, panel, popup and both library layouts', async () => {
  const { s, m: library } = await ready()
  const file = s.library.page.value!.files[0]!.file
  const kept = { conversation: META.sessionId, files: [file], answered: true }
  screenFacts().update({ treeFiles: kept, cardFiles: kept })
  const pane = mount(
    ConversationPane,
    paneProps({
      drawerOpen: true,
      drawerTab: 'changes',
      onReadResource: s.readResource,
      record: record([
        {
          type: 'user_turn',
          attribution: 'app_authored',
          text: 'The report is ready.',
          work: {
            piece: file.piece,
            label: file.label,
            owner: META.sessionId,
            state: 'answered',
            outcome: 'done',
            resources: [file.resourceId],
          },
        },
      ]),
    }),
  )
  await drawnReady()
  await expandAgentCards(pane)
  const key = CSS.escape(file.resourceId)
  const row = `[data-cy="file-rows"] [data-document="${key}"]`
  expect(pane.host.querySelectorAll(`${row}[data-cy="file-row"]`)).toHaveLength(1)
  expect(pane.host.querySelectorAll(`${row}[data-cy="card-file"]`)).toHaveLength(1)
  pane.q('card-files-all').click()
  await nextTick()
  expect(pane.q('all-files-dialog').querySelectorAll(row)).toHaveLength(1)
  expect(library.host.querySelectorAll(row)).toHaveLength(1)
  library.q('files-view-list').click()
  await nextTick()
  expect(library.host.querySelectorAll(row)).toHaveLength(1)
  library.host.querySelector<HTMLButtonElement>(row)!.click()
  await vi.waitFor(() => expect(library.all('canonical-document-viewer')).toHaveLength(1))
  expect(s.readResource).toHaveBeenCalledWith(file.resourceId)
})

it('shows compact Icons by default with visible 13px task/person/kept time, and List preserves IDs/counts/order', async () => {
  const { s, m } = await ready(true, 1440, 1080)
  expect(text(m.q('files-count'))).toBe('80 files · 86 keeps')
  expect(m.all('library-file')).toHaveLength(60)
  const files = m.all('library-file').map((one) => one.dataset.document)
  const first = m.q('library-file')
  assertDrawn(first.querySelector<HTMLElement>('.file-title')!, 'the ordinary file title', m.host)
  for (const element of first.querySelectorAll<HTMLElement>('.file-meta,.kept-time')) {
    expect(parseFloat(getComputedStyle(element).fontSize)).toBeGreaterThanOrEqual(13)
    expect(element.getBoundingClientRect().width).toBeGreaterThan(0)
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1)
  }
  expect(first.querySelector('.file-meta')?.textContent).toMatch(/W\d/)
  expect(first.querySelector('time')?.getAttribute('datetime')).toMatch(/^2026-/)
  m.q('files-view-list').click()
  await nextTick()
  expect(m.all('library-file').map((one) => one.dataset.document)).toEqual(files)
  expect(s.library.page.value?.totalFiles).toBe(80)
  m.q('files-more').click()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(80))
  expect(new Set(m.all('library-file').map((one) => one.dataset.document)).size).toBe(80)
})

it('pins held/given conversation work through rail moves and changes only on Use selected', async () => {
  const { s, m } = await ready()
  m.q('files-scope-conversation').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('11 files · 15 keeps'))
  m.q('files-depth').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('10 files · 13 keeps'))
  s.selected.value = 'promo'
  await nextTick()
  expect(text(m.q('files-scope-conversation'))).toBe('Work in CODEX interim')
  expect(text(m.q('files-count'))).toBe('10 files · 13 keeps')
  m.q('files-use-selected').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('1 files · 1 keeps'))
  expect(s.library.state.includeSubtasks).toBe(false)
})

it('refreshes the pinned conversation label when that conversation is renamed', async () => {
  const { s, m } = await ready()
  m.q('files-scope-conversation').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('11 files · 15 keeps'))
  expect(text(m.q('files-scope-conversation'))).toBe('Work in CODEX interim')

  s.titles.value.brobot = 'Renamed conversation'
  s.library.markStale()
  await nextTick()
  m.q('files-refresh').click()
  await vi.waitFor(() => expect(m.all('files-stale')).toHaveLength(0))
  expect(text(m.q('files-count'))).toBe('11 files · 15 keeps')
  expect(text(m.q('files-scope-conversation'))).toBe('Work in Renamed conversation')

  s.selected.value = 'promo'
  s.titles.value.brobot = 'Pinned conversation renamed again'
  await nextTick()
  expect(text(m.q('files-scope-conversation'))).toBe('Work in Pinned conversation renamed again')
  expect(text(m.q('files-count'))).toBe('11 files · 15 keeps')
})

it('stages task picker choices and depth, supports empty roots and cancels without changing scope', async () => {
  const { s, m } = await ready()
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(m.all('files-task-option')).toHaveLength(4))
  const empty = m.all('files-task-option').find((element) => element.dataset.task === 't21')!
  empty.click()
  m.q('files-task-depth').click()
  m.q('files-task-cancel').click()
  await nextTick()
  expect(s.library.state.scope.type).toBe('workspace')
  expect(s.library.state.includeSubtasks).toBe(true)
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(m.all('files-task-option')).toHaveLength(4))
  m.all('files-task-option')
    .find((element) => element.dataset.task === 't21')!
    .click()
  m.q('files-task-depth').click()
  await nextTick()
  m.q('files-task-use').click()
  await vi.waitFor(() => expect(m.all('files-empty')).toHaveLength(1))
  expect(text(m.q('files-empty'))).toContain('No files handed over yet.')
  expect(s.library.state.scope).toMatchObject({ type: 'task', id: 't21', includeSubtasks: false })
})

it('🔴 with nothing handed over, Files leads to the conversation’s folder', async () => {
  const empty: LibraryApi = async (request) => {
    const answer = await filesLibraryReplies(false).read(request)
    return answer.type === 'files'
      ? { ...answer, files: [], totalFiles: 0, totalKeeps: 0, scopeKeeps: 0, next: null }
      : answer
  }
  const said = 'That folder is no longer there.'
  const show = vi.fn<() => Promise<string | null>>(async () => null)
  const { s, m } = await ready(false, 1180, 880, empty, { name: 'W1', show })
  expect(text(m.q('files-empty'))).toContain('No files handed over yet.')
  const button = m.q('files-folder')
  expect(text(button)).toMatch(/^Show W1 in /)
  assertDrawn(button, 'the button that shows the folder')
  button.click()
  await nextTick()
  expect(show).toHaveBeenCalledTimes(1)
  expect(m.all('files-folder-said')).toHaveLength(0)
  show.mockResolvedValue(said)
  button.click()
  await vi.waitFor(() => expect(text(m.q('files-folder-said'))).toBe(said))
  // A task's files are not about this conversation's folder.
  s.library.task({ id: 't21', label: 'W1.1', title: 'Fictional task' } as never)
  await vi.waitFor(() => expect(s.library.state.scope.type).toBe('task'))
  await vi.waitFor(() => expect(m.all('files-empty')).toHaveLength(1))
  expect(m.all('files-folder')).toHaveLength(0)
})

it('filters with complete facets/counts and resets query/kind/role/sort/view/depth without changing the rail', async () => {
  const { s, m } = await ready()
  const search = m.q('files-search') as HTMLInputElement
  search.value = 'no such alias'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.waitFor(() => expect(m.all('files-clear')).toHaveLength(1))
  expect(text(m.q('files-empty'))).toContain('No files match.')
  m.q('files-clear').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('16 files · 22 keeps'))
  const role = m.q('files-role') as HTMLSelectElement
  role.value = 'input'
  role.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(s.library.page.value?.totalKeeps).toBe(8))
  m.q('files-view-list').click()
  m.q('files-reset').click()
  await vi.waitFor(() => expect(text(m.q('files-count'))).toBe('16 files · 22 keeps'))
  expect(s.library.state).toMatchObject({
    view: 'icons',
    sort: 'newest',
    includeSubtasks: true,
    query: '',
    role: 'all',
    kind: 'all',
  })
  expect(s.selected.value).toBe('brobot')
})

it('opens the precise representative in the shared safe popup, retains it on rail changes, and shows full provenance', async () => {
  const { s, m } = await ready()
  m.q('files-scope-conversation').click()
  await vi.waitFor(() => expect(s.library.page.value?.totalFiles).toBe(11))
  const group = s.library.page.value!.files.find(
    (one) => one.file.sha256 === s.fixture.source.files[0]!.sha256,
  )!
  const trigger = m
    .all('library-file')
    .find((element) => element.dataset.document === group.file.resourceId)!
  trigger.focus()
  trigger.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  expect(s.readResource).toHaveBeenLastCalledWith(group.file.resourceId)
  expect(m.q('overlay-host').getAttribute('aria-label')).toContain(group.file.title)
  s.selected.value = 'promo'
  await nextTick()
  expect(m.all('canonical-document-viewer')).toHaveLength(1)
  m.q('files-provenance').querySelector('summary')!.click()
  await nextTick()
  expect(m.all('files-placement')).toHaveLength(3)
  expect(m.all('files-placement').filter((one) => one.dataset.matching === 'false')).toHaveLength(1)
  expect(text(m.q('files-provenance'))).toContain('Outside this view')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  expect(document.activeElement).toBe(trigger)
})

it('keeps required metadata readable at 390px with long names and supports keyboard search outside modals', async () => {
  const { s, m } = await ready(false, 390, 844)
  const file = s.library.page.value!.files[0]!.file
  const long: LibraryKeep = {
    ...file,
    title: 'A long readable title '.repeat(9),
    name: `${'long-filename-'.repeat(15)}.md`,
    label: 'W19.16.3.123',
    addedBy: { conversation: 'long', identity: 'long', name: 'اسم طويل لشخص يعمل على المراجعة' },
  }
  s.library.page.value = { ...s.library.page.value!, files: [{ file: long, matchingKeeps: 1 }] }
  await nextTick()
  await drawnReady()
  const first = m.q('library-file')
  expect(first.getAttribute('aria-label')).toContain(long.addedBy!.name)
  expect(first.title).toContain(long.name)
  assertClippedButTold(
    first.querySelector<HTMLElement>('.file-title')!,
    'the two-line file title',
    m.host,
  )
  for (const element of first.querySelectorAll<HTMLElement>('.file-meta,.kept-time')) {
    assertDrawn(element, 'the long-name file metadata', m.host)
    expect(parseFloat(getComputedStyle(element).fontSize)).toBeGreaterThanOrEqual(13)
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1)
  }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
  await nextTick()
  expect(document.activeElement).toBe(m.q('files-search'))
  expect(m.q('files-library').scrollWidth).toBeLessThanOrEqual(390)
  m.q('files-view-list').click()
  await nextTick()
  await drawnReady()
  assertDrawn(first.querySelector<HTMLElement>('.file-title')!, 'the List file title', m.host)
  assertDrawn(first.querySelector<HTMLElement>('.extra')!, 'the complete List filename', m.host)
})

it('keeps long pinned conversation and task names recoverable from their clamped scope buttons', async () => {
  const { s, m } = await ready(false, 390, 844)
  s.titles.value.brobot = 'A long fictional conversation name '.repeat(12)
  await nextTick()
  m.q('files-scope-conversation').click()
  await drawnReady()
  assertClippedButTold(m.q('files-scope-conversation'), 'the pinned conversation name', m.host)
  s.library.task({ id: 't21', label: 'W21', title: 'A long fictional task name '.repeat(12) })
  await nextTick()
  await drawnReady()
  assertClippedButTold(m.q('files-scope-task'), 'the selected task name', m.host)
})

it('draws kept times from the supplied local zone and redraws when that zone changes', async () => {
  const zone = ref<LocalZone>({ before: 345 * 60_000, changes: [], rule: null })
  readLocalTimeFrom(() => zone.value)
  const { s, m } = await ready()
  const first = s.library.page.value!.files[0]!
  const keptAt = Date.parse('2026-10-24T23:38:00Z')
  s.library.page.value = {
    ...s.library.page.value!,
    files: [{ ...first, file: { ...first.file, keptAt } }],
  }
  await nextTick()
  const time = m.q('library-file').querySelector('time')!
  expect(text(time)).toContain('05:23')
  expect(text(time)).toContain('25')
  expect(time.dateTime).toBe('2026-10-24T23:38:00.000Z')
  zone.value = { before: -210 * 60_000, changes: [], rule: null }
  await nextTick()
  expect(text(time)).toContain('20:08')
  expect(text(time)).toContain('24')
  expect(time.dateTime).toBe('2026-10-24T23:38:00.000Z')
})

it('preserves same-query data visibly stale after failure and distinguishes initial failure from empty', async () => {
  const fixture = filesLibraryReplies()
  let fail = false
  const read: LibraryApi = (request) =>
    fail ? Promise.resolve(libraryUnavailable('worker', 90)) : fixture.read(request)
  const { s, m } = await ready(false, 1180, 880, read)
  fail = true
  await s.library.refresh()
  await nextTick()
  expect(m.all('library-file')).toHaveLength(16)
  expect(m.all('files-stale')).toHaveLength(1)
  expect(m.all('files-empty')).toHaveLength(0)
  s.library.state.query = 'new'
  await s.library.refresh()
  await nextTick()
  expect(m.all('files-count')).toHaveLength(0)
  expect(m.all('files-empty')).toHaveLength(0)
  expect(text(m.q('files-error'))).toContain('Could not finish')
})

it('retains the complete count and loaded page after a load-more failure, then refreshes explicitly', async () => {
  const fixture = filesLibraryReplies(true)
  let fail = true
  const read: LibraryApi = (request) =>
    request.operation === 'page' && fail
      ? Promise.resolve(libraryUnavailable('worker'))
      : fixture.read(request)
  const { s, m } = await ready(true, 1180, 880, read)
  m.q('files-more').click()
  await vi.waitFor(() => expect(m.all('files-error')).toHaveLength(1))
  expect(m.all('library-file')).toHaveLength(60)
  expect(s.library.page.value?.totalFiles).toBe(80)
  expect(m.all('files-stale')).toHaveLength(1)
  fail = false
  m.q('files-refresh').click()
  await vi.waitFor(() => expect(m.all('files-stale')).toHaveLength(0))
  m.q('files-more').click()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(80))
})

it('uses latest-open-wins through slow reads and refuses an old workspace popup', async () => {
  const { s, m } = await ready()
  const answers = new Map<string, (reading: ResourceReading) => void>()
  s.readResource.mockImplementation(
    (resourceId) => new Promise<ResourceReading>((resolve) => answers.set(resourceId, resolve)),
  )
  const rows = m
    .all('library-file')
    .filter(
      (element) =>
        s.fixture.keeps.find((keep) => keep.resourceId === element.dataset.document)?.form ===
        'markdown',
    )
  const first = rows[0]!,
    second = rows[1]!,
    a = first.dataset.document!,
    b = second.dataset.document!
  const reading = (resourceId: string): ResourceReading => ({
    ok: true,
    resourceId,
    form: 'markdown',
    name: `${resourceId}.md`,
    path: '/fictional/kept/file',
    bytes: 1,
    text: '# Fictional slow read',
  })
  first.click()
  await vi.waitFor(() => expect(answers.has(a)).toBe(true))
  second.click()
  await vi.waitFor(() => expect(answers.has(b)).toBe(true))
  answers.get(b)!(reading(b))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  answers.get(a)!(reading(a))
  await nextTick()
  expect(text(m.q('canonical-document-id'))).toBe(b)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  first.click()
  await vi.waitFor(() => expect(s.readResource).toHaveBeenCalledTimes(3))
  s.workspace.value = 'another-workspace'
  await nextTick()
  answers.get(a)!(reading(a))
  await nextTick()
  await nextTick()
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  expect(s.library.opened.value).toBeNull()
})

it('traps keyboard focus in the descriptive popup, leaves slash there, and enters an exact task from provenance', async () => {
  const { s, m } = await ready()
  const target = m
    .all('library-file')
    .find(
      (element) =>
        s.fixture.keeps.find((keep) => keep.resourceId === element.dataset.document)?.form ===
        'markdown',
    )!
  target.focus()
  target.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  const overlay = m.q('overlay-host')
  const stops = [
    ...overlay.querySelectorAll<HTMLElement>('button,summary,input,select,[tabindex="0"]'),
  ].filter((element) => element.offsetParent !== null)
  stops[0]!.focus()
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }),
  )
  expect(document.activeElement).toBe(stops.at(-1))
  stops.at(-1)!.focus()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
  expect(document.activeElement).toBe(stops[0])
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
  expect(document.activeElement).not.toBe(m.q('files-search'))
  m.q('files-provenance').querySelector('summary')!.click()
  await nextTick()
  const placement = m.q('files-placement'),
    file = s.library.provenance.value!.keeps[0]!.file
  placement.querySelector('button')!.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))
  expect(s.library.state.scope).toMatchObject({
    type: 'task',
    id: file.piece,
    includeSubtasks: false,
  })
  expect(document.activeElement).toBe(m.q('files-search'))
})

it('gives different content with the same title distinct accessible names and draws unknown forms honestly', async () => {
  const { s, m } = await ready()
  const duplicate = m
    .all('library-file')
    .filter(
      (element) =>
        element.querySelector('.file-title')?.textContent ===
        'Unfinished-session warning and enabled Send',
    )
  expect(duplicate).toHaveLength(2)
  expect(duplicate[0]!.getAttribute('aria-label')).not.toBe(
    duplicate[1]!.getAttribute('aria-label'),
  )
  const original = s.library.page.value!.files[0]!
  s.library.page.value = {
    ...s.library.page.value!,
    files: [{ ...original, file: { ...original.file, form: null, name: 'unknown.data' } }],
  }
  await nextTick()
  expect(m.q('library-file').querySelector('.glyph')?.getAttribute('data-kind')).toBe('unknown')
  expect(text(m.q('library-file').querySelector('.glyph')!)).toBe('?')
})

it('makes a picker interrupted by a pending library query recoverable', async () => {
  const fixture = filesLibraryReplies()
  let cancelTasks: ((result: Awaited<ReturnType<LibraryApi>>) => void) | undefined
  let blocked = true
  const read: LibraryApi = async (request) => {
    if (request.operation === 'tasks' && blocked)
      return new Promise((resolve) => {
        cancelTasks = resolve
      })
    if (request.operation === 'query' && cancelTasks) {
      cancelTasks(libraryUnavailable('cancelled'))
      cancelTasks = undefined
      blocked = false
    }
    return fixture.read(request)
  }
  const { m } = await ready(false, 1180, 880, read)
  const input = m.q('files-search') as HTMLInputElement
  input.value = 'file'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(m.all('files-task-error')).toHaveLength(1))
  expect(text(m.q('files-task-error'))).toContain('interrupted')
  m.q('files-task-retry').click()
  await vi.waitFor(() => expect(m.all('files-task-option')).toHaveLength(4))
  expect(m.all('files-task-error')).toHaveLength(0)
})

it('retries a busy file list immediately', async () => {
  await page.viewport(1180, 880)
  const fixture = filesLibraryReplies()
  let queries = 0
  const s = stage(false, async (request) => {
    if (request.operation === 'query' && queries++ === 0) return libraryUnavailable('busy')
    return fixture.read(request)
  })
  const m = mount(s.component, {}, { width: 1180, height: 880 })
  await vi.waitFor(() => expect(m.all('files-error')).toHaveLength(1))
  const retry = m.q('files-retry') as HTMLButtonElement
  expect(retry.disabled).toBe(false)
  retry.click()
  expect(queries).toBe(2)
  await vi.waitFor(() => expect(m.all('files-count')).toHaveLength(1))
  expect(m.all('files-error')).toHaveLength(0)
})

it('retries a busy task read immediately', async () => {
  const fixture = filesLibraryReplies()
  let taskReads = 0
  const read: LibraryApi = async (request) => {
    if (request.operation === 'tasks' && taskReads++ === 0) return libraryUnavailable('busy')
    return fixture.read(request)
  }
  const { m } = await ready(false, 1180, 880, read)
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(m.all('files-task-error')).toHaveLength(1))
  const retry = m.q('files-task-retry') as HTMLButtonElement
  expect(retry.disabled).toBe(false)
  retry.click()
  expect(taskReads).toBe(2)
  await vi.waitFor(() => expect(m.all('files-task-option').length).toBeGreaterThan(0))
  expect(m.all('files-task-error')).toHaveLength(0)
})

it('makes provenance interrupted by a background refresh recoverable without silently mixing snapshots', async () => {
  const fixture = filesLibraryReplies()
  let cancelLocations: ((result: Awaited<ReturnType<LibraryApi>>) => void) | undefined
  let blocked = true,
    expired = false
  const read: LibraryApi = async (request) => {
    if (request.operation === 'provenance') {
      if (blocked)
        return new Promise((resolve) => {
          cancelLocations = resolve
        })
      if (expired) return libraryUnavailable('invalid-cursor')
    }
    if (request.operation === 'query' && cancelLocations) {
      cancelLocations(libraryUnavailable('cancelled'))
      cancelLocations = undefined
      blocked = false
      expired = true
    }
    return fixture.read(request)
  }
  const { s, m } = await ready(false, 1180, 880, read)
  m.all('library-file')
    .find(
      (element) =>
        fixture.keeps.find((keep) => keep.resourceId === element.dataset.document)?.form ===
        'markdown',
    )!
    .click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  m.q('files-provenance').querySelector('summary')!.click()
  await s.library.refresh()
  await vi.waitFor(() => expect(m.all('files-provenance-error')).toHaveLength(1))
  expect(text(m.q('files-provenance-error'))).toContain('interrupted')
  m.q('files-provenance-retry').click()
  await vi.waitFor(() => expect(m.all('files-provenance-refresh')).toHaveLength(1))
  m.q('files-provenance-refresh').click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))
  expect(s.library.page.value?.totalFiles).toBe(16)
})

it('marks an open task catalog stale on a known mutation and refreshes it before use', async () => {
  const { s, m } = await ready()
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(m.all('files-task-option')).toHaveLength(4))
  m.q('files-task-option').click()
  await nextTick()
  s.library.markStale()
  await nextTick()
  expect(text(m.q('files-task-picker'))).toContain('Earlier reading')
  expect((m.q('files-task-use') as HTMLButtonElement).disabled).toBe(true)
  const refresh = [...m.q('files-task-picker').querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Refresh tasks',
  )!
  refresh.click()
  await vi.waitFor(() => expect(text(m.q('files-task-picker'))).not.toContain('Earlier reading'))
  expect((m.q('files-task-use') as HTMLButtonElement).disabled).toBe(false)
})

it('shows approved lower bounds, scrolls a continuation, and replaces them with exact final counts', async () => {
  const replies = filesLibraryReplies(true)
  const { s, m } = await ready(true, 1180, 650, async (request) => {
    const answer = await replies.read(request)
    if (answer.type === 'files' && request.operation === 'query' && request.query.query === '')
      return {
        ...answer,
        complete: false,
        totalFiles: 60,
        totalKeeps: 60,
        facets: {
          kinds: { all: 60, documents: 0, images: 0 },
          roles: { all: 60, made: 0, input: 0 },
        },
      }
    return answer.type === 'files' ? { ...answer, complete: true } : answer
  })
  expect(text(m.q('files-count'))).toBe('60+ files · 60+ keeps')
  expect(text(m.q('files-reading-more'))).toBe('File list incomplete.')
  expect(m.q('files-kind').textContent).toContain('All kinds (60+)')
  const results = m.q('files-results')
  results.scrollTop = results.scrollHeight
  results.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(80))
  expect(text(m.q('files-count'))).toBe('80 files · 86 keeps')
  expect(m.all('files-reading-more')).toHaveLength(0)
  s.library.state.query = 'no fictional file matches this phrase'
  await vi.waitFor(() => expect(m.all('files-empty')).toHaveLength(1))
  expect(text(m.q('files-empty'))).toContain('No files match.')
})

it('uses the task title shown after refreshing an already selected task', async () => {
  const fixture = filesLibraryReplies()
  let renamed = false
  const read: LibraryApi = async (request) => {
    const answer = await fixture.read(request)
    if (!renamed || answer.type !== 'tasks') return answer
    return {
      ...answer,
      tasks: answer.tasks.map((task) =>
        task.id === 't21' ? { ...task, title: 'Updated report title' } : task,
      ),
    }
  }
  const { s, m } = await ready(false, 1180, 880, read)
  const task = () => m.all('files-task-option').find((row) => row.dataset.task === 't21')!
  m.q('files-scope-task').click()
  await vi.waitFor(() => expect(task()).toBeDefined())
  expect(task().textContent).not.toContain('Updated report title')
  task().click()

  renamed = true
  s.library.markStale()
  await nextTick()
  await page.getByRole('button', { name: 'Refresh tasks' }).click()
  await vi.waitFor(() => expect(task().textContent).toContain('Updated report title'))
  expect(task().getAttribute('aria-pressed')).toBe('true')
  m.q('files-task-use').click()
  await vi.waitFor(() => expect(m.all('files-task-picker')).toHaveLength(0))

  expect(s.library.query.value.scope).toMatchObject({ type: 'task', id: 't21' })
  expect(m.q('files-scope-task').textContent).toContain('Updated report title')
})

it('reads the edited search while a slow file opening reports a busy reader', async () => {
  const fixture = filesLibraryReplies()
  let finishLocations!: (answer: Awaited<ReturnType<LibraryApi>>) => void
  const read: LibraryApi = async (request) =>
    request.operation === 'provenance'
      ? new Promise((resolve) => {
          finishLocations = resolve
        })
      : fixture.read(request)
  const { s, m } = await ready(false, 1180, 880, read)
  let finishDocument!: (answer: ResourceReading) => void
  s.readResource.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishDocument = resolve
      }),
  )
  const file = s.library.page.value!.files[0]!.file
  m.q('library-file').click()
  await vi.waitFor(() => expect(finishDocument).toBeTypeOf('function'))
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  const search = m.q('files-search') as HTMLInputElement
  search.value = 'fictional missing report'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  finishLocations(libraryUnavailable('busy'))
  await vi.waitFor(() => expect(s.library.provenanceError.value?.cause).toBe('busy'))

  finishDocument({
    ok: true,
    resourceId: file.resourceId,
    form: file.form ?? 'markdown',
    name: file.name,
    path: '/fictional/kept/report',
    bytes: file.bytes,
    text: '# Fictional report',
  })
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))
  await vi.waitFor(() => expect(m.all('files-empty')).toHaveLength(1))
  expect(text(m.q('files-empty'))).toContain('No files match.')
})

it('lists a file the person attached as "You", opens it where it sits, and says only that it is gone', async () => {
  const opened: MessagePathTarget[] = []
  ;(window as unknown as { api: unknown }).api = {
    runtime: {
      resolveMessagePaths: async () => [],
      openMessagePath: async (target: MessagePathTarget) => {
        opened.push(target)
        return { ok: false, reason: 'gone' }
      },
      revealMessagePath: async () => ({ ok: false, reason: 'gone' }),
    },
  }
  const path = '/fictional/garden/garden-notes.md'
  const attached: LibraryKeep = {
    resourceId: 'attached:1:0',
    title: 'garden-notes.md',
    name: 'garden-notes.md',
    clipped: false,
    form: 'markdown',
    bytes: 0,
    role: 'input',
    keptAt: Date.parse('2026-12-09T12:05:00Z'),
    sha256: 'a'.repeat(64),
    addedBy: null,
    piece: 'work_fictional_root',
    label: 'W1',
    pieceTitle: null,
    breadcrumb: 'W1',
    path,
  }
  const reply: FilesLibraryResult = {
    type: 'files',
    complete: true,
    snapshot: 'fictional-snapshot',
    readAt: Date.parse('2026-12-09T20:00:00Z'),
    stale: false,
    metrics: { rows: 1, bytes: 1, elapsedMs: 1, cacheBytes: 1 },
    files: [{ file: attached, matchingKeeps: 1 }],
    totalFiles: 1,
    totalKeeps: 1,
    scopeKeeps: 1,
    scopeTask: null,
    facets: { kinds: { all: 1, documents: 1, images: 0 }, roles: { all: 1, made: 0, input: 1 } },
    next: null,
  }
  try {
    const { s, m } = await ready(false, 1180, 880, async (request) =>
      request.operation === 'query' ? reply : libraryUnavailable('worker'),
    )
    expect(text(m.q('files-count'))).toBe('1 files · 1 keeps')
    expect(m.all('files-empty')).toHaveLength(0)
    const row = m.q('library-file')
    expect(text(row)).toContain('garden-notes.md')
    expect(text(row.querySelector('.file-meta')!)).toMatch(/^W1 · You · /)
    expect(row.dataset.document).toBeUndefined()
    row.click()
    await vi.waitFor(() => expect(opened).toEqual([{ sessionId: null, text: path }]))
    await vi.waitFor(() =>
      expect(text(m.host.querySelector('.message-path-failure')!)).toBe('That file is gone.'),
    )
    expect(s.readResource).not.toHaveBeenCalled()
    expect(m.all('canonical-document-viewer')).toHaveLength(0)
  } finally {
    delete (window as unknown as { api?: unknown }).api
  }
})
