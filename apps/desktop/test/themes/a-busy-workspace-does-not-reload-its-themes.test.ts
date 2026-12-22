import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pollFolder } from '../../src/main/folder-poll'
import { writeActiveTheme } from '../../src/main/themes/state'
import type { ThemeStore } from '../../src/main/themes/store'
import { childTheme, createHostFixture, putTheme, type HostFixture } from './host-fixtures'

/**
 * The workspace's folder holds the chosen theme and also the database, which changes all the time
 * while agents work. A reload decodes every picture of every theme, so a write to the database may
 * not cause one, while every real change still shows without a restart.
 */

const LOOK_MS = 10
/** Many looks, and longer than the 300 ms the store waits for a burst to end. */
const LONG_ENOUGH_TO_RELOAD_MS = 600

let fixture: HostFixture
let store: ThemeStore
beforeEach(async () => {
  fixture = await createHostFixture()
  await putTheme(fixture.library, 'chosen', childTheme('chosen'))
  store = fixture.store({
    watch: (path, recursive, changed, options) =>
      pollFolder(path, recursive, changed, { ...options, everyMs: LOOK_MS }),
  })
  await store.start()
  await wait(LOOK_MS * 5)
})
afterEach(() => fixture.cleanup())

/** What the windows were last told: the active theme, and every theme's name. */
function told(): { active: string; names: () => readonly string[] } {
  const last = { active: store.snapshot().active, themes: store.snapshot().themes }
  store.onChanged((change) => Object.assign(last, change))
  return {
    get active() {
      return last.active
    },
    names: () => last.themes.map((theme) => theme.name),
  }
}
const soon = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 5_000 })

it('does not reload the themes when the database is written', async () => {
  const refresh = vi.spyOn(store, 'refresh')
  for (let write = 0; write < 5; write++) {
    await appendFile(join(fixture.userData, 'brobot2.sqlite-wal'), 'a page')
    await wait(LOOK_MS * 3)
  }
  await wait(LONG_ENOUGH_TO_RELOAD_MS)
  expect(refresh).not.toHaveBeenCalled()
})

it('shows a new choice, an edit of the theme in use and an added theme', async () => {
  const windows = told()
  await writeActiveTheme(fixture.userData, 'chosen')
  await soon(() => expect(windows.active).toBe('chosen'))
  await putTheme(fixture.library, 'chosen', childTheme('chosen', 'Edited in use'))
  await soon(() => expect(windows.names()).toContain('Edited in use'))
  await putTheme(fixture.library, 'added', childTheme('added', 'Added'))
  await soon(() => expect(windows.names()).toContain('Added'))
})

it('shows a theme an agent saves and one it sets', async () => {
  const windows = told()
  expect(await store.save({ theme: childTheme('made', 'Made by an agent') }, 'an agent')).toEqual(
    expect.objectContaining({ id: 'made' }),
  )
  expect(windows.names()).toContain('Made by an agent')
  expect(await store.set('made', 'an agent')).toEqual(expect.objectContaining({ active: 'made' }))
  expect(windows.active).toBe('made')
})
