import { describe, expect, it } from 'vitest'
import { BUILT_IN_SKILL_NAMES } from '../src/shared/built-in-skills'
import { skillDigest, verifyBuiltInSkills } from '../src/main/skills/built-in-catalogue'

const description = 'Check the totals.'
const bodies = new Map(
  BUILT_IN_SKILL_NAMES.map((name) => [
    name,
    `---\nname: ${name}\ndescription: ${description}\n---\nFollow the request.\n`,
  ]),
)
const catalogue = () => ({
  formatVersion: 3,
  version: 'v1',
  skills: BUILT_IN_SKILL_NAMES.map((name) => ({
    name,
    description,
    sha256: skillDigest(bodies.get(name)!),
    bytes: Buffer.byteLength(bodies.get(name)!, 'utf8'),
  })),
})

describe('the built-in skill catalogue format', () => {
  it('reads each skill’s name, description and bytes, and digests the whole', () => {
    const read = verifyBuiltInSkills(catalogue(), bodies)
    expect(read.catalogue).toEqual(catalogue())
    expect(read.digest).toBe(skillDigest(JSON.stringify(catalogue())))
  })

  it('refuses older formats, a reminder line and any other field', () => {
    for (const formatVersion of [1, 2])
      expect(() => verifyBuiltInSkills({ ...catalogue(), formatVersion }, bodies)).toThrow()
    const withLine = catalogue()
    expect(() =>
      verifyBuiltInSkills(
        {
          ...withLine,
          skills: withLine.skills.map((skill) => ({
            ...skill,
            reminder: `${skill.name} — Check.`,
          })),
        },
        bodies,
      ),
    ).toThrow()
    expect(() => verifyBuiltInSkills({ ...catalogue(), extra: true }, bodies)).toThrow()
  })
})
