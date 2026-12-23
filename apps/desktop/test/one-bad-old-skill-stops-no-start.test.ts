import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'
import { convertSharedSkills } from '../src/main/skills/shared-conversion'
import { SharedSkillDiscovery } from '../src/main/skills/shared-discovery'
import { F093World } from './lib/f093-host'
import { writeLegacySkill } from './lib/legacy-skill-rows'
import { homesIn, libraryIn } from './lib/skill-library-homes'

/** Agents start whatever becomes of the skills kept in old places; what fails is in the log. */

const body = '---\nname: recipe-check\ndescription: A fictional recipe.\n---\n\nCheck it.\n'
let world: F093World
let discoveries: SharedSkillDiscovery[]
let logged: string[]
beforeEach(() => {
  world = new F093World()
  discoveries = []
  logged = []
  vi.spyOn(console, 'warn').mockImplementation((...words) => void logged.push(words.join(' ')))
})
afterEach(async () => {
  for (const one of discoveries) one.close()
  await world.dispose()
  vi.restoreAllMocks()
})

/** One start of the app: it moves the old skills once, as the app does, and then runs agents. */
function theAppStarts() {
  const { userData, db } = world
  const moved = convertSharedSkills(userData, db, homesIn(userData))
  moved.catch(() => {})
  const shared = new SharedSkillDiscovery(
    userData,
    moved,
    () => readBuiltInSkills(resolve(import.meta.dirname, '../resources/built-in-skills')),
    libraryIn(userData),
  )
  discoveries.push(shared)
  return world.buildHost(false, {
    sharedSkillsRoot: () => shared.root(),
    prepareSharedSkills: () => shared.prepareLaunch(),
    beforeSkillDiscovery: () => shared.library.beforeOffer(),
    prepareBuiltInSkills: async ({ isCurrent }) => ({
      context: { root: join(userData, 'built-ins'), skills: [] },
      version: 'v23',
      isCurrent,
    }),
  })
}

function anOldSkill(name: string): string {
  const folder = join(world.userData, 'provider-homes/default/lark/codex/skills', name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), body.replace('recipe-check', name))
  return folder
}
/** A link in it leads to a folder that is gone, so the skill can be neither read nor moved. */
function thatCannotBeMoved(folder: string): string {
  const link = join(folder, 'assets')
  symlinkSync(join(world.userData, 'a-folder-that-is-gone'), link, 'junction')
  return link
}
const skills = () =>
  readdirSync(join(world.userData, 'skills')).filter((name) => !name.startsWith('.'))
const sharedRootGiven = () => world.end.newest().options.sharedSkillsRoot

describe.each(['claude', 'codex'] as const)('a %s agent', (provider) => {
  it('starts although an old skill cannot be moved, and has the other skills', async () => {
    const bad = anOldSkill('broken-recipe')
    const link = thatCannotBeMoved(bad)
    const gone = join(world.userData, 'provider-homes/default/ada')
    symlinkSync(join(world.userData, 'a-home-that-is-gone'), gone, 'junction')
    anOldSkill('recipe-check')
    const host = theAppStarts()

    await world.open(host, provider, 'wren')
    expect(sharedRootGiven()).toBe(join(world.userData, 'skills'))
    expect(skills()).toEqual(['recipe-check'])
    expect(existsSync(join(bad, 'SKILL.md'))).toBe(true)
    expect(logged.join('\n')).toContain(bad)
    expect(logged.join('\n')).toContain(gone)

    rmSync(link, { recursive: true, force: true })
    await world.open(host, provider, 'cora')
    expect(skills()).toEqual(['broken-recipe', 'recipe-check'])
  })

  it('starts although the folder of the shared skills cannot be used', async () => {
    writeFileSync(join(world.userData, 'skills'), 'not a folder')
    const host = theAppStarts()

    await world.open(host, provider, 'wren')
    expect(sharedRootGiven()).toBeUndefined()
    expect(logged.join('\n')).toContain(join(world.userData, 'skills'))
  })
})

it('keeps a person’s own old skills for a later start when the move failed before them', async () => {
  writeLegacySkill(world.db, {
    origin: 'person',
    name: 'recipe-check',
    description: 'A fictional recipe.',
    body,
    version: 'v1',
  })
  const inTheWay = join(world.userData, 'skills-off/.imports')
  mkdirSync(dirname(inTheWay), { recursive: true })
  writeFileSync(inTheWay, 'not a folder')
  const first = theAppStarts()
  await world.open(first, 'codex', 'wren')
  rmSync(inTheWay)
  await world.open(first, 'codex', 'cora')
  expect(skills()).toEqual([])

  await world.open(theAppStarts(), 'codex', 'finch')
  expect(skills()).toEqual(['recipe-check'])
})

it('lets a turn go on when an original that was turned off cannot be hidden', async () => {
  writeFileSync(join(world.userData, 'skills-conversion.json'), 'not a record')
  await expect(libraryIn(world.userData).beforeOffer()).resolves.toBeUndefined()
  expect(logged.join('\n')).toContain('skills-conversion.json')
})
