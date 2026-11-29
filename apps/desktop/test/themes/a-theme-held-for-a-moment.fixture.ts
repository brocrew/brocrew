import type { PathLike } from 'node:fs'
import { readdir, readFile, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { expect } from 'vitest'
import { ACTIVE_THEME_FILE } from '../../src/main/themes/state'
import { themeProblem } from '../../src/main/themes/words'
import { childTheme, createHostFixture, RED_PNG, type HostFixture } from './host-fixtures'

/**
 * A host for each case, and the helpers that hold a theme file for a moment and look for
 * leftovers.
 */

export let fixture: HostFixture
export async function setUp(): Promise<void> {
  fixture = await createHostFixture()
}
export async function cleanUp(): Promise<void> {
  await fixture.cleanup()
}

export const held = (code: string): Error =>
  Object.assign(new Error(`fictional ${code}: held by another program`), { code })

type Matches = (from: string, to: string) => boolean

export function heldFor(times: number, code: string, matches: Matches) {
  let left = times
  return {
    /** Whether this hold would refuse the rename now, counting the refusal if so. */
    refuses(from: string, to: string): boolean {
      if (!matches(from, to) || left <= 0) return false
      left -= 1
      return true
    },
    async rename(from: PathLike, to: PathLike): Promise<void> {
      if (this.refuses(String(from), String(to))) throw held(code)
      await rename(from, to)
    },
    refusalsLeft: () => left,
  }
}

export const intoLibrary = (id: string) => (from: string, to: string) =>
  to === join(fixture.library, id) && basename(from).startsWith(`.theme-${id}-`)
export const outOfLibrary = (id: string) => (from: string, to: string) =>
  from === join(fixture.library, id) && basename(to).startsWith(`.theme-${id}.`)
export const theRollback = (id: string) => (from: string, to: string) =>
  to === join(fixture.library, id) && basename(from).endsWith('.previous')
export const theChoice = (_from: string, to: string) =>
  to === join(fixture.userData, ACTIVE_THEME_FILE)

export async function anOriginal() {
  const store = fixture.store({ problem: themeProblem })
  await store.start()
  expect(
    await store.save({
      theme: childTheme('mine', 'Original'),
      assets: [{ name: 'red.png', base64: RED_PNG.toString('base64') }],
      activate: true,
    }),
  ).toMatchObject({ outcome: 'ok', active: 'mine' })
  return {
    theme: await readFile(join(fixture.library, 'mine', 'theme.json')),
    active: await readFile(join(fixture.userData, ACTIVE_THEME_FILE)),
  }
}

export async function noLeftovers(): Promise<void> {
  expect((await readdir(fixture.library)).filter((name) => name.startsWith('.theme-'))).toEqual([])
}
