import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { homesIn, libraryIn } from './lib/skill-library-homes'
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { SharedSkillDiscovery } from '../src/main/skills/shared-discovery'
import { SharedSkillLibrary } from '../src/main/skills/shared-library'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'

/** A change shows within one look at the folders (a second), so the waits allow a few. */
const FOLDER_LOOK = 5000
let root: string
let service: SharedSkillDiscovery
const shipped = () =>
  readBuiltInSkills(resolve(import.meta.dirname, '../resources/built-in-skills'))
const text = (name: string, body = 'Check the fictional recipe.') =>
  `---\nname: ${name}\ndescription: A fictional recipe.\n---\n\n${body}\n`
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fictional-shared-discovery-'))
  await new SharedSkillLibrary(root, homesIn(root)).convert(async () => [])
  service = new SharedSkillDiscovery(root, Promise.resolve(), shipped, libraryIn(root))
})
afterEach(async () => {
  service.close()
  await rm(root, { recursive: true, force: true })
})
it('waits for conversion before exposing one real plugin root, without copying built-ins into it', async () => {
  let ready!: () => void
  service.close()
  service = new SharedSkillDiscovery(
    root,
    new Promise<void>((done) => {
      ready = done
    }),
    shipped,
    libraryIn(root),
  )
  let finished = false
  const pending = service.root().then((path) => {
    finished = true
    return path
  })
  await new Promise((done) => setTimeout(done, 10))
  expect(finished).toBe(false)
  ready()
  await expect(pending).resolves.toBe(join(root, 'skills'))
  expect(
    JSON.parse(await readFile(join(root, 'skills/.claude-plugin/plugin.json'), 'utf8')),
  ).toEqual({ name: 'shared-skills', version: '1.0.0', skills: ['./'] })
  expect((await service.list()).filter((one) => one.builtIn)).toHaveLength(8)
})
it('sees additions, edits and removals by looking at the folders without restarting', async () => {
  await service.list()
  const library = service.library
  await library.save('recipe-check/SKILL.md', text('recipe-check'))
  await vi.waitFor(
    async () => expect((await service.list()).filter((one) => !one.builtIn)).toHaveLength(1),
    { timeout: FOLDER_LOOK },
  )
  const atHand = () =>
    service.promptSkillsAtHand()?.entries.find((skill) => skill.id === 'shared:recipe-check')
  await vi.waitFor(() => expect(atHand()).toMatchObject({ name: 'recipe-check' }), {
    timeout: FOLDER_LOOK,
  })
  const previous = atHand()?.revision
  await library.save('recipe-check/SKILL.md', text('recipe-check', 'A changed recipe.'))
  await vi.waitFor(
    async () =>
      expect((await service.list()).find((one) => !one.builtIn)?.body).toContain(
        'A changed recipe.',
      ),
    { timeout: FOLDER_LOOK },
  )
  await vi.waitFor(
    () => {
      expect(atHand()).toMatchObject({ name: 'recipe-check' })
      expect(atHand()?.revision).not.toBe(previous)
    },
    { timeout: FOLDER_LOOK },
  )
  await rm(join(root, 'skills/recipe-check'), { recursive: true })
  await vi.waitFor(
    async () => expect((await service.list()).filter((one) => !one.builtIn)).toEqual([]),
    { timeout: FOLDER_LOOK },
  )
  await vi.waitFor(() => expect(atHand()).toBeUndefined(), { timeout: FOLDER_LOOK })
})
it('lists more than eight shared folders, including duplicate native names, and moves an entire skill off and on', async () => {
  for (let n = 0; n < 12; n++)
    await service.library.save(`recipe-${n}/SKILL.md`, text('recipe-check'))
  await mkdir(join(root, 'skills/recipe-0/assets'))
  await writeFile(join(root, 'skills/recipe-0/assets/map.bin'), new Uint8Array([0, 255, 3]))
  expect((await service.list()).filter((one) => !one.builtIn)).toHaveLength(12)
  await expect(
    service.window({ operation: 'shared-toggle', folder: 'recipe-0', enabled: false }),
  ).resolves.toEqual({ operation: 'shared-toggle' })
  expect((await service.list()).find((one) => one.folder === 'recipe-0')?.enabled).toBe(false)
  expect(await readFile(join(root, 'skills-off/recipe-0/assets/map.bin'))).toEqual(
    Buffer.from([0, 255, 3]),
  )
  await service.window({ operation: 'shared-toggle', folder: 'recipe-0', enabled: true })
  expect((await service.list()).find((one) => one.folder === 'recipe-0')?.enabled).toBe(true)
  expect(await readFile(join(root, 'skills/recipe-0/SKILL.md'), 'utf8')).toBe(text('recipe-check'))
})
it('a conflicting off/on move preserves both existing folders', async () => {
  await service.library.save('recipe-check/SKILL.md', text('recipe-check'))
  await service.library.setEnabled('recipe-check', false)
  await service.library.save('recipe-check/SKILL.md', text('recipe-check', 'A different recipe.'))
  await expect(service.library.setEnabled('recipe-check', true)).rejects.toThrow()
  expect(await readFile(join(root, 'skills-off/recipe-check/SKILL.md'), 'utf8')).toBe(
    text('recipe-check'),
  )
  expect(await readFile(join(root, 'skills/recipe-check/SKILL.md'), 'utf8')).toContain(
    'A different recipe.',
  )
})

it('reads ordinary quoted and multiline descriptions without changing the source bytes', async () => {
  const original =
    '---\nname: "recipe-check"\ndescription: >\n  Check the flour,\n  then the water.\n---\n\nCheck the quantities.\n'
  await service.library.save('recipe-check/SKILL.md', original)
  const skill = (await service.list()).find((one) => !one.builtIn)
  expect(skill?.name).toBe('recipe-check')
  expect(skill?.description).toBe('Check the flour, then the water.')
  expect(skill?.body).toBe(original)
})

it('moves new native folders before discovery on every start or resume, for all profiles', async () => {
  const home = join(root, 'provider-homes/default/cora/codex')
  const original = join(home, 'skills/recipe-check')
  await mkdir(original, { recursive: true })
  await writeFile(join(original, 'SKILL.md'), text('recipe-check'))
  await service.prepareLaunch()
  if (process.platform === 'win32')
    await new SharedSkillLibrary(root, homesIn(root), undefined, Date.now, 'win32').convert(
      async () => [],
    )
  await expect(lstat(original)).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await service.list()).find((one) => one.folder === 'recipe-check')?.body).toBe(
    text('recipe-check'),
  )
  await service.prepareLaunch()
  expect((await service.list()).filter((one) => !one.builtIn)).toHaveLength(1)
  await service.library.setEnabled('recipe-check', false)
  await mkdir(original, { recursive: true })
  await writeFile(join(original, 'SKILL.md'), text('recipe-check', 'A replacement recipe.'))
  await service.prepareLaunch()
  if (process.platform === 'win32')
    await new SharedSkillLibrary(root, homesIn(root), undefined, Date.now, 'win32').convert(
      async () => [],
    )
  await expect(lstat(original)).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await service.list()).find((one) => one.folder === 'recipe-check')?.enabled).toBe(false)
  expect((await service.list()).find((one) => one.folder === 'recipe-check-2')?.body).toContain(
    'A replacement recipe.',
  )
})

it('lists good neighbors and names a broken linked folder in both shared and profile reads', async () => {
  service.close()
  service = new SharedSkillDiscovery(
    root,
    Promise.resolve(),
    shipped,
    libraryIn(root),
    (profileId) => ({
      profileId,
    }),
  )
  const good = join(root, 'skills', 'good')
  await mkdir(good, { recursive: true })
  await writeFile(join(good, 'SKILL.md'), text('good'))
  const broken = join(root, 'skills', 'broken')
  await symlink(join(root, 'missing-folder'), broken, 'dir')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect((await service.list()).some((skill) => skill.folder === 'good')).toBe(true)
  expect(
    warning.mock.calls.some(
      (call) => String(call[0]).includes(broken) && String(call[0]).includes('ENOENT'),
    ),
  ).toBe(true)
  warning.mockClear()
  const reply = await service.window({ operation: 'profile-list', profileId: 'lark' })
  expect(reply.operation).toBe('profile-list')
  if (reply.operation === 'profile-list')
    expect(reply.skills.some((skill) => skill.folder === 'good')).toBe(true)
  expect(
    warning.mock.calls.some(
      (call) => String(call[0]).includes(broken) && String(call[0]).includes('ENOENT'),
    ),
  ).toBe(true)
})
