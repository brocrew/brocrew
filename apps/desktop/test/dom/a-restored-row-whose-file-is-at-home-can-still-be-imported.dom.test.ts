import { afterEach, expect, it, vi } from 'vitest'
import SessionLibrary from '../../src/renderer/src/components/SessionLibrary.vue'
import type { ImportedFromHome } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'
import { entry, page, stub, stubbed } from './library-filter-fixture'

/**
 * A bundle restored with nothing readable in it, for a conversation whose provider file the
 * person's home still lists: the row says it was restored, and still offers Import from that file.
 */
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

it('a restored row with nothing readable and its file at home still offers Import', async () => {
  const restored = entry({
    id: 'library-cedar',
    recordId: 'record-cedar',
    provider: 'claude',
    providerSessionId: 'fictional-cedar',
    origin: 'restored',
    onDisk: true,
    readable: false,
  })
  stub(() => page({ entries: [restored], matched: 1 }))
  const importUserHomeSession = vi.fn(async (): Promise<ImportedFromHome> => ({
    outcome: 'imported',
    sessionId: 'record-cedar',
    readable: true,
    note: 'Read in from its file.',
  }))
  Object.assign(stubbed().api!.runtime, { importUserHomeSession })

  const view = mount(SessionLibrary, {}, { width: 1280, height: 900 })
  await expect.poll(() => view.all('library-import-library-cedar').length).toBe(1)
  expect(view.q('library-row-library-cedar').getAttribute('data-origin')).toBe('restored')

  view.q('library-import-library-cedar').click()
  expect(importUserHomeSession).toHaveBeenCalledExactlyOnceWith({
    provider: 'claude',
    providerSessionId: 'fictional-cedar',
  })
})
