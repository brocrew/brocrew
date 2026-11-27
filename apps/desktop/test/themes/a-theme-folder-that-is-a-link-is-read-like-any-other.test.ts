import { readdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { childTheme, createHostFixture, putTheme, RED_PNG, type HostFixture } from './host-fixtures'

let fixture: HostFixture
beforeEach(async () => {
  fixture = await createHostFixture()
})
afterEach(async () => {
  await fixture.cleanup()
})

describe('links under the theme library', () => {
  it('does not follow a link at the library folder itself, which is written to', async () => {
    const target = join(fixture.outside, 'library')
    await putTheme(target, 'elsewhere', childTheme('elsewhere'))
    await rm(fixture.library, { recursive: true, force: true })
    await symlink(target, fixture.library, 'dir')
    const store = fixture.store()
    await store.start()
    expect(store.snapshot().themes.filter((row) => row.source === 'mine')).toEqual([])
    expect(await store.delete('elsewhere')).toMatchObject({ outcome: 'refused' })
    expect(await readdir(target)).toEqual(['elsewhere'])
  })

  it('stops at a folder link that leads back into its own theme', async () => {
    const folder = await putTheme(fixture.library, 'loops', childTheme('loops'), {
      'assets/red.png': RED_PNG,
    })
    await symlink(join(folder, 'assets'), join(folder, 'assets/again'), 'dir')
    const store = fixture.store()
    await store.start()
    expect(store.snapshot().themes.find((row) => row.id === 'loops')?.status).toBe('refused')
    expect(store.raw('loops')).toBeNull()
  })
})
