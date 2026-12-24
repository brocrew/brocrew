import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nodeFs, type RecoveryFs } from '../src/main/recovery/files'
import { SharedSkillLibrary } from '../src/main/skills/shared-library'
import { homesIn } from './lib/skill-library-homes'

/** Agent starts wait for each other on the move, so a refused one must not be waited out there. */

let root: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'fictional-unmovable-')))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

async function anOldSkill(profile: string, name: string): Promise<string> {
  const folder = join(root, 'provider-homes/default', profile, 'codex/skills', name)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: Fictional.\n---\n`)
  return folder
}

it('waits out a brief hold on a skill an agent’s start has just copied', async () => {
  const held = await anOldSkill('lark', 'new-recipe')
  let refusals = 2
  const fs: RecoveryFs = {
    ...nodeFs,
    rm: async (path, options) => {
      if (path === held && refusals > 0) {
        refusals -= 1
        throw Object.assign(new Error('fictional held file'), { code: 'EBUSY' })
      }
      return nodeFs.rm(path, options)
    },
  }
  const library = new SharedSkillLibrary(root, homesIn(root), fs, Date.now, 'win32')
  await library.convert()
  expect(await readdir(join(root, 'provider-homes/default/lark/codex/skills'))).toEqual([])
  expect(await readdir(library.active)).toEqual(['new-recipe'])
})

describe.each([...new Set([process.platform, 'win32' as const])])('moving on %s', (platform) => {
  it('is tried once at an agent’s start, and done once it is allowed', async () => {
    const refused = await anOldSkill('lark', 'kept-recipe')
    await anOldSkill('wren', 'plain-recipe')
    let allowed = false
    let tries = 0
    const refuse = (path: string): void => {
      if (allowed || path !== refused) return
      tries += 1
      throw Object.assign(new Error('fictional access refused'), { code: 'EACCES' })
    }
    const fs: RecoveryFs = {
      ...nodeFs,
      rename: async (from, to) => (refuse(from), nodeFs.rename(from, to)),
      rm: async (path, options) => (refuse(path), nodeFs.rm(path, options)),
    }
    const library = new SharedSkillLibrary(root, homesIn(root), fs, Date.now, platform)
    await library.convert(async () => [])
    expect(await readdir(join(root, 'provider-homes/default/wren/codex/skills'))).toEqual([])

    tries = 0
    await library.convert()
    expect(tries).toBe(1)

    allowed = true
    await library.convert()
    expect(await readdir(join(root, 'provider-homes/default/lark/codex/skills'))).toEqual([])
    expect((await readdir(library.active)).sort()).toEqual(['kept-recipe', 'plain-recipe'])
  })
})
