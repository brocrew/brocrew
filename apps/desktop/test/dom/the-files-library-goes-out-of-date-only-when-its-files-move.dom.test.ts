import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  FilesLibraryController,
  LibraryApi,
} from '../../src/renderer/src/composables/useFilesLibrary'
import type { FilesLibraryResult } from '../../src/shared/files-library'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
} from './runtime-screen-fixture'

// The window's own Files library, as the screen makes it.
const made = vi.hoisted(() => ({ library: null as FilesLibraryController | null }))
vi.mock('../../src/renderer/src/composables/useFilesLibrary', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('../../src/renderer/src/composables/useFilesLibrary')>()
  return {
    ...real,
    provideFilesLibrary: (library: FilesLibraryController) => {
      made.library = library
      real.provideFilesLibrary(library)
    },
  }
})

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(() => {
  made.library = null
  installRuntimeScreenFixture()
})
afterEach(disposeRuntimeScreenFixture)

const firstPage: Extract<FilesLibraryResult, { type: 'files' }> = {
  type: 'files',
  snapshot: 'fictional-snapshot',
  readAt: 1,
  stale: false,
  metrics: { rows: 1, bytes: 1, elapsedMs: 1, cacheBytes: 1 },
  files: [
    {
      file: {
        resourceId: 'res_fictional_plan',
        sha256: 'a'.repeat(64),
        name: 'plan.md',
        title: 'Fictional plan',
        bytes: 12,
        role: 'made',
        form: 'markdown',
        keptAt: 1,
        piece: 'piece-fictional',
        label: 'W1.1',
        pieceTitle: 'Draft the plan',
        breadcrumb: 'W1 / W1.1 · Draft the plan',
        addedBy: null,
        clipped: false,
      },
      matchingKeeps: 1,
    },
  ],
  totalFiles: 2,
  totalKeeps: 2,
  scopeKeeps: 2,
  scopeTask: null,
  facets: { kinds: { all: 2, documents: 2, images: 0 }, roles: { all: 2, made: 2, input: 0 } },
  next: 'fictional-next-page',
}

it('stays current, with its next page open, when conversations, work or agents move and no file does', async () => {
  const read = vi.fn<LibraryApi>(async () => firstPage)
  Object.assign(window.api.runtime, { filesLibrary: read })
  mount(RuntimeScreen, {})
  await vi.waitFor(() => expect(made.library).not.toBeNull())
  const library = made.library!
  // The first reading waits for the screen to know its workspace.
  await vi.waitFor(async () => {
    await library.refresh()
    expect(library.page.value).not.toBeNull()
  })
  expect(library.page.value!.stale).toBe(false)

  // Conversations, work, agents and the person's queue move. None of these says that a file, a
  // task or a name Files reads changed; main says that on its own, so the reading stays current.
  for (const what of ['conversations', 'work', 'agents', 'persons'] as const) changed({ what })
  expect(library.page.value!.stale).toBe(false)
  expect(library.page.value!.next).toBe('fictional-next-page')

  // Main says what Files reads moved: now the reading is out of date.
  changed({ what: 'files' })
  expect(library.page.value!.stale).toBe(true)
})
