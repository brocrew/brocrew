import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homesIn, libraryIn } from './lib/skill-library-homes'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SharedSkillLibrary } from '../src/main/skills/shared-library'
import { SharedSkillDiscovery } from '../src/main/skills/shared-discovery'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'
import { ThemeStore } from '../src/main/themes/store'
import { themeRoots } from '../src/main/themes/state'

const opened = vi.hoisted(() => ({ watches: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    watch: (...args: Parameters<typeof real.watch>) => {
      opened.watches += 1
      return real.watch(...args)
    },
  }
})

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fictional-folder-watch-'))
  opened.watches = 0
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('a watched folder is looked at, never held by the operating system', () => {
  it('the themes folder watch opens no file-event watcher, so Quit has none to close', async () => {
    const appData = join(root, 'app-data')
    const userData = join(root, 'user-data')
    const resources = join(root, 'resources')
    const roots = themeRoots({ appData, userData, resources, hidden: false })
    for (const path of [roots.library, roots.builtIns, userData])
      await mkdir(path, { recursive: true })
    const store = new ThemeStore({
      ...roots,
      defaultTheme: 'defined',
      builtInIds: [],
      loader: { sample: () => true },
      problem: (kind) => `fictional:${kind}`,
      trash: (path) => rm(path, { recursive: true }),
      openFolder: async () => undefined,
    })
    try {
      await store.start()
      expect(opened.watches).toBe(0)
    } finally {
      await store.close()
    }
  })

  it('the shared skills folders open no file-event watcher either', async () => {
    await new SharedSkillLibrary(root, homesIn(root)).convert(async () => [])
    const shipped = () =>
      readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills'))
    const service = new SharedSkillDiscovery(root, Promise.resolve(), shipped, libraryIn(root))
    try {
      await service.root()
      await writeFile(join(root, 'skills', 'note.txt'), 'x')
      expect(opened.watches).toBe(0)
    } finally {
      service.close()
    }
  })
})
