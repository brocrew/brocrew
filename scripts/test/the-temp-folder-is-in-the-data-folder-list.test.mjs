import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MANIFEST, WORKSPACE } from '../lib/data-folder.mjs'

/**
 * The folder BroCrew makes for agents' throwaway files is one of the data folder's own entries, so
 * the reset script names it as the workspace's instead of meeting it as an unknown one.
 */
const REPO = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

describe('the temp folder in the data folder list', () => {
  it('is listed as a folder of the workspace, under the name the app gives it', () => {
    const source = readFileSync(join(REPO, 'apps/desktop/src/main/temp-files/folder.ts'), 'utf8')
    const name = /join\(data, '([^']+)'\)/.exec(source)?.[1]
    expect(name, 'the app names its temp folder inside the data folder').toBeDefined()
    expect(MANIFEST).toContainEqual({
      name,
      expect: 'dir',
      why: WORKSPACE,
      source: 'main/temp-files/folder.ts',
    })
  })
})
