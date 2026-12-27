import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import FilesLibraryPreview from '../../src/renderer/src/components/FilesLibraryPreview.vue'
import {
  createFilesLibrary,
  provideFilesLibrary,
  type FilesLibraryController,
  type LibraryApi,
} from '../../src/renderer/src/composables/useFilesLibrary'
import { screenFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { filesLibraryReplies } from '../fixtures/files-library-replies'
import type { FilesLibraryResult } from '../../src/shared/files-library'
import { mount, paneProps, record, unmountAll, visible } from './harness'

// Standalone legacy list and work-search checks remain in legacy-kept-file-lists.dom.test.ts.
// This suite exercises the workspace library through the actual conversation pane.
// Every negative below is paired with a reading of the same surface.
afterEach(() => {
  unmountAll()
  screenFacts().update({ treeFiles: null })
  screenFacts().update({ cardFiles: null })
})

/** `taken` is the width of what stands beside the conversation. */
async function pane(read?: LibraryApi, width = 1180, taken = 0) {
  const beside = ref(taken)
  await page.viewport(width, 880)
  const fixture = filesLibraryReplies()
  const selected = shallowRef('brobot')
  const shown = shallowRef(record([], 'brobot'))
  let library!: FilesLibraryController
  const component = defineComponent({
    setup() {
      library = createFilesLibrary({
        read: read ?? fixture.read,
        workspace: () => 'fictional',
        selected: () => selected.value,
        conversationName: (id) => (id === 'brobot' ? 'CODEX interim' : 'Promotion'),
      })
      provideFilesLibrary(library)
      return () =>
        h('div', { style: 'display:flex;flex:1;min-width:0;min-height:0' }, [
          h('aside', { style: `width:${beside.value}px;flex:none` }),
          h(
            ConversationPane,
            paneProps({
              record: shown.value,
              onReadResource: async (resourceId: string) => ({
                ok: true,
                resourceId,
                form: 'markdown',
                name: 'fictional.md',
                path: '/fictional/kept/fictional.md',
                bytes: 1,
                text: '# Fictional document',
              }),
            }),
          ),
          h(FilesLibraryPreview, {
            library,
            workspace: 'fictional',
            read: async (resourceId: string) => ({
              ok: true as const,
              resourceId,
              form: 'markdown' as const,
              name: 'fictional.md',
              path: '/fictional/kept/fictional.md',
              bytes: 1,
              text: '# Fictional document',
            }),
          }),
        ])
    },
  })
  const m = mount(component, {}, { width, height: 880 })
  m.q('main-tab-files').click()
  await nextTick()
  return {
    m,
    beside,
    selected,
    shown,
    get library() {
      return library
    },
    fixture,
  }
}

it('counts the complete workspace independently of the selected conversation tree', async () => {
  const { m } = await pane()
  await vi.waitFor(() => expect(m.q('main-tab-files-count').textContent).toContain('16'))
  expect(m.all('library-file')).toHaveLength(16)
  screenFacts().update({ treeFiles: { conversation: 'brobot', files: [], answered: true } })
  await nextTick()
  expect(m.q('main-tab-files-count').textContent).toContain('16')
  expect(m.all('library-file')).toHaveLength(16)
})

it('fits two icon columns and readable wrapping filters beside the collapsed rail at 390px', async () => {
  const { m } = await pane(undefined, 390, 64)
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  const files = m.all('library-file'),
    first = files[0]!.getBoundingClientRect(),
    second = files[1]!.getBoundingClientRect()
  expect(second.top).toBe(first.top)
  expect(second.left).toBeGreaterThan(first.left)
  for (const select of m.q('files-library').querySelectorAll('select'))
    expect(select.getBoundingClientRect().width).toBeGreaterThanOrEqual(140)
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
})

it('goes by the room it has in a wide window, and keeps the search and the cursor', async () => {
  const { m, beside, library } = await pane(undefined, 1600, 796)
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  const field = m.q('files-search') as HTMLInputElement
  const search = () => field.closest('.search')!.getBoundingClientRect()
  const page = m.q('conversation-files')
  expect(search().width).toBe(804 - 2 * 22 - 2 * 16)

  field.focus()
  library.state.query = 'report'
  await nextTick()
  field.setSelectionRange(2, 4)
  beside.value = 1040
  await nextTick()
  expect(page.getBoundingClientRect().width).toBe(560)
  expect(search().width).toBe(560 - 2 * 16)
  expect(page.scrollWidth).toBeLessThanOrEqual(560)
  const buttons = [...page.querySelectorAll('header button, header select')]
  for (const one of buttons) {
    const box = one.getBoundingClientRect()
    expect(box.right).toBeLessThanOrEqual(search().right)
    expect(box.top >= search().bottom || box.bottom <= search().top).toBe(true)
  }
  expect(m.q('files-search')).toBe(field)
  expect(document.activeElement).toBe(field)
  expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['report', 2, 4])
})

it('draws no zero count before the first complete worker reading', async () => {
  let resolve!: (result: FilesLibraryResult) => void
  const fixture = filesLibraryReplies()
  const { m } = await pane(
    () =>
      new Promise<FilesLibraryResult>((done) => {
        resolve = done
      }),
  )
  expect(m.all('main-tab-files-count')).toHaveLength(0)
  expect(m.all('files-empty')).toHaveLength(0)
  resolve(
    await fixture.read({
      operation: 'query',
      query: { scope: { type: 'workspace' }, query: '', kind: 'all', role: 'all', sort: 'newest' },
    }),
  )
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  expect(m.q('main-tab-files-count').textContent).toContain('16')
})

it('preserves library filters, loaded files, view and a pinned conversation across rail and tab changes', async () => {
  const { m, library, shown, selected } = await pane()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  m.q('files-scope-conversation').click()
  await vi.waitFor(() => expect(library.page.value?.totalFiles).toBe(11))
  library.state.view = 'list'
  library.state.role = 'input'
  library.state.includeSubtasks = false
  await vi.waitFor(() => expect(library.page.value?.totalFiles).toBe(3))
  const ids = m.all('library-file').map((one) => one.dataset.document)
  shown.value = record([], 'promo')
  selected.value = 'promo'
  await nextTick()
  expect(m.q('main-tab-files').getAttribute('aria-selected')).toBe('true')
  expect(m.q('files-scope-conversation').textContent).toContain('CODEX interim')
  expect(m.all('library-file').map((one) => one.dataset.document)).toEqual(ids)
  m.q('main-tab-conversation').click()
  await nextTick()
  expect(visible(m.q('conversation-files'))).toBe(false)
  m.q('main-tab-files').click()
  await nextTick()
  expect(library.state).toMatchObject({ view: 'list', role: 'input', includeSubtasks: false })
  expect(m.all('library-file').map((one) => one.dataset.document)).toEqual(ids)
})

it('opens a library representative directly without recovering it from old tree/card arrays', async () => {
  const { m, library, shown, selected } = await pane()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  expect(useWhoCalledWhom().treeFiles.value).toBeNull()
  expect(useWhoCalledWhom().cardFiles.value).toBeNull()
  const item = m
    .all('library-file')
    .find(
      (one) =>
        library.page.value!.files.find((group) => group.file.resourceId === one.dataset.document)!
          .file.form === 'markdown',
    )!
  const id = item.dataset.document
  item.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  expect(m.q('canonical-document-id').textContent).toBe(id)
  expect(m.q('canonical-document-title').textContent).toBe(library.opened.value!.file.title)
  shown.value = record([], 'promo')
  selected.value = 'promo'
  await nextTick()
  expect(m.all('canonical-document-viewer')).toHaveLength(1)
})

it('shows that the tab count is provisional while more files are being read', async () => {
  const fixture = filesLibraryReplies()
  const { m } = await pane(async (request) => {
    const answer = await fixture.read(request)
    if (answer.type !== 'files' || request.operation !== 'query') return answer
    return {
      ...answer,
      complete: false,
      files: answer.files.slice(0, 2),
      next: 'fictional-next-page',
      totalFiles: 2,
      totalKeeps: 2,
    }
  })

  await vi.waitFor(() => expect(m.q('files-count').textContent).toContain('2+ files'))
  expect(m.all('library-file')).toHaveLength(2)
  expect(m.q('main-tab-files-count').textContent).toContain('2+')
})
