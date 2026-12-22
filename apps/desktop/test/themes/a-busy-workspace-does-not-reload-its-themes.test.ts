import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pollFolder } from '../../src/main/folder-poll'
import { writeActiveTheme } from '../../src/main/themes/state'
import { childTheme, createHostFixture, putTheme, type HostFixture } from './host-fixtures'

/**
 * The workspace's folder holds the chosen theme and also the database, which changes all the time
 * while agents work. A reload decodes every picture of every theme, so only the choice, or a
 * change in the themes folder, may cause one.
 */

const LOOK_MS = 10
/** Many looks, and longer than the 300 ms the store waits for a burst to end. */
const LONG_ENOUGH_TO_RELOAD_MS = 600
const WITHIN = { timeout: 5_000 }

let fixture: HostFixture
beforeEach(async () => {
  fixture = await createHostFixture()
})
afterEach(() => fixture.cleanup())

it('reloads the themes when the choice or a theme changes, not when the database does', async () => {
  await putTheme(fixture.library, 'chosen', childTheme('chosen'))
  const store = fixture.store({
    watch: (path, recursive, changed, options) =>
      pollFolder(path, recursive, changed, { ...options, everyMs: LOOK_MS }),
  })
  await store.start()
  await wait(LOOK_MS * 5)
  const refresh = vi.spyOn(store, 'refresh')

  for (let write = 0; write < 5; write++) {
    await appendFile(join(fixture.userData, 'brobot2.sqlite-wal'), 'a page')
    await wait(LOOK_MS * 3)
  }
  await wait(LONG_ENOUGH_TO_RELOAD_MS)
  expect(refresh).not.toHaveBeenCalled()

  await writeActiveTheme(fixture.userData, 'chosen')
  await vi.waitFor(() => expect(store.snapshot().active).toBe('chosen'), WITHIN)

  const names = () => store.snapshot().themes.map((theme) => theme.name)
  await putTheme(fixture.library, 'added', childTheme('added', 'Added'))
  await vi.waitFor(() => expect(names()).toContain('Added'), WITHIN)
  await putTheme(fixture.library, 'added', childTheme('added', 'Edited since'))
  await vi.waitFor(() => expect(names()).toContain('Edited since'), WITHIN)
})
