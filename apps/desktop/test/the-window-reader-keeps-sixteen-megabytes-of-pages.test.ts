import { expect, it, onTestFinished } from 'vitest'
import { openWorkerReader } from '../src/main/db/connection'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { AppDatabase } from '../src/main/db/connection'
import { filesLibraryFixture } from './helpers/files-library-fixture'

/**
 * The window reader keeps 16 MB of pages, as the main writer does; any other worker reader keeps
 * the 4 MB that `openWorkerReader` gives.
 */
it('gives the window reader 16 MB of page cache and the other worker readers 4 MB', () => {
  const f = filesLibraryFixture()
  onTestFinished(() => f.close())
  const engine = new WindowReadEngine(f.file)
  onTestFinished(() => engine.close())
  const windowReader = (engine as unknown as { db: AppDatabase }).db
  expect(windowReader.pragma('cache_size', { simple: true })).toBe(-16000)

  const other = openWorkerReader(f.file, 'work-search')
  onTestFinished(() => {
    other.close()
  })
  expect(other.pragma('cache_size', { simple: true })).toBe(-4096)
})
