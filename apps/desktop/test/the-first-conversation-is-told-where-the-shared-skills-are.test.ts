import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { InstructionContext } from '../src/main/runtime/factory-text'
import { SharedSkillDiscovery } from '../src/main/skills/shared-discovery'
import { SharedSkillLibrary } from '../src/main/skills/shared-library'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'
import { homesIn, libraryIn } from './lib/skill-library-homes'
import { startsAndWhatTheyWereTold } from './lib/starts-and-what-they-were-told'

/**
 * The line that says where the shared skills are comes from what BroCrew knows of them, and it knows
 * that only once a start has prepared them. The first conversation after BroCrew opens read its
 * instructions before that, so it lacked the line the next one had.
 */

let data: string
let discovery: SharedSkillDiscovery
beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'fictional-first-conversation-'))
  await new SharedSkillLibrary(data, homesIn(data)).convert(async () => [])
  discovery = new SharedSkillDiscovery(
    data,
    Promise.resolve(),
    () => readBuiltInSkills(resolve(import.meta.dirname, '../resources/built-in-skills')),
    libraryIn(data),
  )
})
afterEach(async () => {
  discovery.close()
  await rm(data, { recursive: true, force: true })
})

/** What the host reads before a start prepares anything: the shared folder only if it was read before. */
const asTheHostReadsIt = (work: string): InstructionContext =>
  ({
    profileSlug: 'mira',
    displayName: 'Mira',
    cwd: work,
    startedBy: null,
    root: null,
    sharedSkillsDirectory: discovery.promptSkillsAtHand()?.root,
  }) as InstructionContext

/** Starts conversations one after another, as a BroCrew that has just opened does; what each was told. */
function startsTold(
  provider: Provider,
  shared: boolean,
  starts: number,
): Promise<readonly string[]> {
  const work = join(data, 'work')
  return startsAndWhatTheyWereTold(starts, {
    provider,
    address: 'W1',
    work,
    context: () => asTheHostReadsIt(work),
    folders: {
      ...(shared
        ? {
            sharedSkillsRoot: () => discovery.root(),
            prepareSharedSkills: () => discovery.prepareLaunch(),
            beforeSkillDiscovery: async () => {},
          }
        : {}),
      prepareBuiltInSkills: async ({ isCurrent }) => ({
        context: { root: join(data, 'built-ins'), skills: [] },
        version: 'v1',
        isCurrent,
      }),
    },
  })
}

describe('the conversation that starts first after BroCrew opens', () => {
  it.each(['claude', 'codex'] as const)(
    'is told where the shared skills are, as the next one is (%s)',
    async (provider) => {
      const line = `- Shared skills: ${join(data, 'skills')}. Add or edit a skill there; changes appear in a later turn.`
      const told = await startsTold(provider, true, 2)
      expect(told[0]).toContain(line)
      expect(told[1]).toContain(line)
      expect(told[0]).toBe(told[1])
    },
  )

  it.each(['claude', 'codex'] as const)(
    'is told nothing of them where it has no shared skills to be given (%s)',
    async (provider) => {
      const told = await startsTold(provider, false, 2)
      for (const text of told) expect(text).not.toContain('Shared skills:')
    },
  )
})
