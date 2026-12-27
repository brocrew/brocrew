import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import FilesLibraryPreview from '../../src/renderer/src/components/FilesLibraryPreview.vue'
import {
  createFilesLibrary,
  provideFilesLibrary,
  type FilesLibraryController,
  type LibraryApi,
} from '../../src/renderer/src/composables/useFilesLibrary'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { filesLibraryReplies } from '../fixtures/files-library-replies'
import { mount, paneProps, record, unmountAll, visible } from './harness'
import { conv, forestDrawn, task, viewOf, withFiles } from './forest-fixture'
import { kept } from './work-card-files.fixture'

// Standalone legacy list and work-search checks remain in legacy-kept-file-lists.dom.test.ts.
// This suite opens the attached files from a count in the Graph, in the actual conversation pane.
// Every negative below is paired with a reading of the same surface.
afterEach(() => {
  unmountAll()
  screenFacts().update({ treeFiles: null })
  screenFacts().update({ cardFiles: null })
})

const FOREST = viewOf([
  conv('brobot', null),
  conv('sess_ada', 'brobot'),
  withFiles(task('sess_ada', 'work_1', 'W1.1', 'Read the plan', 'brobot'), 1),
])

async function pane(read?: LibraryApi, narrow = false) {
  const width = narrow ? 390 : 1180
  await page.viewport(width, 880)
  screenFacts().update({
    treeFiles: {
      conversation: 'brobot',
      files: [kept({ resourceId: 'res_attached', piece: 'work_1', label: 'W1.1' })],
      answered: true,
    },
  })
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
          ...(narrow ? [h('aside', { style: 'width:64px;flex:none' })] : []),
          h(
            ConversationPane,
            paneProps({
              record: shown.value,
              forest: FOREST,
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
  m.q('main-tab-graph').click()
  await forestDrawn()
  m.q('forest-task-files').click()
  await nextTick()
  library.reset()
  return {
    m,
    selected,
    shown,
    get library() {
      return library
    },
    fixture,
  }
}

it('fits two icon columns and readable wrapping filters beside the collapsed rail at 390px', async () => {
  const { m } = await pane(undefined, true)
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

it('preserves library filters, loaded files, view and a pinned conversation across tab changes', async () => {
  const { m, library, selected } = await pane()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  m.q('files-scope-conversation').click()
  await vi.waitFor(() => expect(library.page.value?.totalFiles).toBe(11))
  library.state.view = 'list'
  library.state.role = 'input'
  library.state.includeSubtasks = false
  await vi.waitFor(() => expect(library.page.value?.totalFiles).toBe(3))
  const ids = m.all('library-file').map((one) => one.dataset.document)
  selected.value = 'promo'
  await nextTick()
  expect(m.q('main-tab-graph').getAttribute('aria-selected')).toBe('true')
  expect(m.q('files-scope-conversation').textContent).toContain('CODEX interim')
  expect(m.all('library-file').map((one) => one.dataset.document)).toEqual(ids)
  m.q('main-tab-conversation').click()
  await nextTick()
  expect(visible(m.q('files-library'))).toBe(false)
  m.q('main-tab-graph').click()
  await nextTick()
  expect(library.state).toMatchObject({ view: 'list', role: 'input', includeSubtasks: false })
  expect(m.all('library-file').map((one) => one.dataset.document)).toEqual(ids)
})

it('opens a library representative directly without recovering it from old tree/card arrays', async () => {
  const { m, library, selected } = await pane()
  await vi.waitFor(() => expect(m.all('library-file')).toHaveLength(16))
  screenFacts().update({ treeFiles: null })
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
  selected.value = 'promo'
  await nextTick()
  expect(m.all('canonical-document-viewer')).toHaveLength(1)
})

it('gives the Graph back when the person picks another conversation', async () => {
  const { m, shown } = await pane()
  expect(visible(m.q('files-library'))).toBe(true)
  shown.value = record([], 'promo')
  await nextTick()
  expect(m.all('files-library')).toHaveLength(0)
  expect(m.all('attachments-back')).toHaveLength(0)
  expect(m.q('main-tab-graph').getAttribute('aria-selected')).toBe('true')
})
