import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeAutoMemoryDir } from '@brobot2/runtime/claude'
import { withProviderHomeLock } from '@brobot2/runtime/provider-home'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { holdBriefly } from '../../../plugins/shared/test/held-file'
import { digest } from '../src/main/plugins/node-host-files'
import { PluginProfileLedger } from '../src/main/plugins/lifecycle/profile-ledger'
import { removeMemoryEntry } from '../src/main/runtime/agent-memory'
import { SharedSkillLibrary } from '../src/main/skills/shared-library'
import { homesIn } from './lib/skill-library-homes'

describe.runIf(process.platform === 'win32')('while another program briefly holds a file', () => {
  let root = ''
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'fictional-held-')))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('lets an agent’s folder lock go', async () => {
    const home = join(root, 'fern')

    await withProviderHomeLock(home, () => holdBriefly(`${home}.lock`))

    expect(existsSync(`${home}.lock`)).toBe(false)
    expect(await withProviderHomeLock(home, () => 'next', { timeoutMs: 100 })).toBe('next')
  }, 90_000)

  it('removes a memory a person deletes', async () => {
    const homesRoot = join(root, 'homes')
    const homeOf = () => join(homesRoot, 'default', 'lark', 'claude')
    const entry = join(claudeAutoMemoryDir(homeOf()), 'note.md')
    await mkdir(claudeAutoMemoryDir(homeOf()), { recursive: true })
    await writeFile(entry, 'Fictional note.')
    holdBriefly(entry)

    const removed = removeMemoryEntry({
      profileId: 'lark',
      homesRoot,
      homeOf,
      provider: 'claude',
      entry,
      check: () => {},
    })

    expect(removed).toMatchObject({ ok: true, textBefore: 'Fictional note.' })
    expect(existsSync(entry)).toBe(false)
  }, 90_000)

  it('moves a skill an agent made into the shared skills', async () => {
    const source = join(root, 'provider-homes/default/lark/codex/skills/recipe-check')
    await mkdir(source, { recursive: true })
    await writeFile(
      join(source, 'SKILL.md'),
      '---\nname: recipe-check\ndescription: Check a fictional recipe.\n---\n\nCheck it.\n',
    )
    const library = new SharedSkillLibrary(root, homesIn(root))
    holdBriefly(join(source, 'SKILL.md'))

    await library.convert(async () => [])

    expect(await readdir(join(library.active, 'recipe-check'))).toEqual(['SKILL.md'])
    expect(existsSync(source)).toBe(false)
  }, 90_000)

  it('moves it whole at an agent’s start too', async () => {
    const source = join(root, 'provider-homes/default/lark/codex/skills/recipe-check')
    await mkdir(source, { recursive: true })
    await writeFile(
      join(source, 'SKILL.md'),
      '---\nname: recipe-check\ndescription: Fictional.\n---\n',
    )
    await writeFile(join(source, 'notes.md'), 'Fictional notes.')
    const library = new SharedSkillLibrary(root, homesIn(root))
    holdBriefly(join(source, 'notes.md'))

    await library.convert()

    expect(await readdir(library.active)).toEqual(['recipe-check'])
    expect(existsSync(source)).toBe(false)
  }, 90_000)

  it('records a plugin’s profile change', async () => {
    const id = '11111111-1111-4111-a111-111111111114'
    const ledger = new PluginProfileLedger(root)
    await ledger.reserve(id, 0)
    const left = join(
      root,
      'profile-apply',
      digest(Buffer.from(id)),
      'intents',
      `${'2'.padStart(16, '0')}.json.0123456789ab.tmp`,
    )
    await writeFile(left, 'cut off', { mode: 0o600 })
    holdBriefly(left)

    expect(await ledger.reserve(id, 1)).toBe(2)
    expect(existsSync(left)).toBe(false)
  }, 90_000)
})
