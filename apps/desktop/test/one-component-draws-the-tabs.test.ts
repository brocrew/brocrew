import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), '../src/renderer/src')

/**
 * One row of tabs looks and works the same everywhere, so `TabStrip` draws it. "Waiting on you"
 * keeps its big totals; the other names here have still to move over.
 */
it('no other component draws its own tabs', () => {
  const drawing = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.vue'))
    .filter((file) => /role="tab(list)?"/.test(readFileSync(join(RENDERER, file), 'utf8')))
    .map((file) => basename(file))
    .sort()
  expect(drawing).toEqual([
    'ConversationMain.vue',
    'SessionDrawer.vue',
    'TabStrip.vue',
    'ToolRun.vue',
    'WaitingOnYou.vue',
  ])
})
