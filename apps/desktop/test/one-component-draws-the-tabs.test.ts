import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/src')

/**
 * One row of tabs looks and works the same everywhere, so `TabStrip` draws it. Only "Waiting on
 * you" keeps its own, with its big totals.
 */
it('no other component draws its own tabs', () => {
  const drawing = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.vue'))
    .filter((file) => /role="tab(list)?"/.test(readFileSync(join(RENDERER, file), 'utf8')))
    .map((file) => basename(file))
    .sort()
  expect(drawing).toEqual(['TabStrip.vue', 'WaitingOnYou.vue'])
})
