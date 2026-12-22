import { join } from 'node:path'
import type { SkillPolicy } from '../skill-policy'

/** OpenCode loads the skill folders BroCrew names at launch and reports no list of them. */
export const skills: SkillPolicy = {
  asGiven: () => ({ listed: null, at: null, dropped: null, why: 'not-listed-yet' }),
  builtInScope: null,
  discoveryRoot: 'skills',
  initialFiles: () => new Map<string, string>(),
  installedEntry(relative) {
    if (/^skills(?:\/[a-z][a-z0-9-]{0,63})?$/.test(relative)) return 'directory'
    return /^skills\/[a-z][a-z0-9-]{0,63}\/SKILL\.md$/.test(relative) ? 'file' : null
  },
  fileFor: (name) => `skills/${name}/SKILL.md`,
  launchedEntry: (root, skill) => ({
    name: skill.name,
    description: skill.description,
    path: join(root, skill.name, 'SKILL.md'),
  }),
}
