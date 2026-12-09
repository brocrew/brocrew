import { providerKnowledge } from '../providers/provider-table'
import {
  constants,
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { BuiltInSkillsContext } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import { BUILT_IN_SKILLS_FAILURE, BUILT_IN_SKILL_NAMES } from '../../shared/built-in-skills'
import { verifyBuiltInSkills, type VerifiedBuiltInSkills } from './built-in-catalogue'
import { retainSkillView, sweepSkillViews } from './sweep-skill-views'
import { builtInSkillView, installNewSkillView, type NewSkillViewStorage } from './skill-view'

export interface PreparedBuiltInSkills {
  readonly sharedRoot?: string
  readonly context: BuiltInSkillsContext
  readonly version: string
  readonly isCurrent: () => boolean
}

function boundedFile(path: string, maximum: number): string {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      if (!fstatSync(fd).isFile()) throw new Error('Not a regular skill file')
      const bytes = Buffer.alloc(maximum + 1)
      let length = 0
      while (length < bytes.length) {
        const got = readSync(fd, bytes, length, bytes.length - length, null)
        if (got === 0) break
        length += got
      }
      if (length > maximum) throw new Error(`Skill exceeds ${maximum} bytes`)
      return bytes.subarray(0, length).toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch (cause) {
    throw new Error(`${path}: ${String(cause)}`, { cause })
  }
}

export function readBuiltInSkills(directory: string): VerifiedBuiltInSkills {
  const manifestPath = join(directory, 'manifest.json')
  try {
    const manifest: unknown = JSON.parse(boundedFile(manifestPath, 65_536))
    const bodies = new Map<string, string>()
    for (const name of BUILT_IN_SKILL_NAMES)
      bodies.set(name, boundedFile(join(directory, name, 'SKILL.md'), 65_536))
    return verifyBuiltInSkills(manifest, bodies)
  } catch (cause) {
    throw new Error(`${manifestPath}: ${String(cause)}`, { cause })
  }
}

/** Keep a successful run's source; a failed read is retried after the source is repaired. */
export function keptShippedSkills(directory: string): () => VerifiedBuiltInSkills {
  let kept: VerifiedBuiltInSkills | undefined
  try {
    kept = readBuiltInSkills(directory)
  } catch {
    /* The next attempt names the current error. */
  }
  return () => (kept ??= readBuiltInSkills(directory))
}

function viewStorage(home: string): NewSkillViewStorage {
  return {
    async reserve(digest) {
      return mkdtempSync(join(home, `brobot-skills-${digest}-`))
    },
    async createDirectory(root, path) {
      mkdirSync(join(root, path), { mode: 0o700 })
    },
    async createFile(root, path, text) {
      writeFileSync(join(root, path), text, { flag: 'wx', mode: 0o600 })
    },
  }
}

export async function prepareBuiltInSkills(input: {
  provider: Provider
  providerHome: string
  managedRoot: string
  /** The shipped skills this run keeps ({@link keptShippedSkills}). */
  shipped: () => VerifiedBuiltInSkills
  /** The skills a text pack gives, already held to the shipped catalogue's rules. */
  skills?: VerifiedBuiltInSkills
  isCurrent: () => boolean
  /** Settles only after the provider is confirmed stopped, including a slow close. */
  inUseUntil?: Promise<void>
}): Promise<PreparedBuiltInSkills> {
  try {
    const bundle = input.skills ?? input.shipped()
    const view = builtInSkillView(input.provider, bundle, bundle.catalogue.skills)
    const installed = await installNewSkillView(
      viewStorage(resolve(input.providerHome)),
      view,
      input.isCurrent,
    )
    retainSkillView(installed.root, input.inUseUntil)
    void sweepSkillViews(input.managedRoot, resolve(input.providerHome), installed.root)
    return {
      context: {
        root: installed.discoveryPath,
        skills: view.skills.map((item) =>
          providerKnowledge[input.provider].skills.launchedEntry(installed.discoveryPath, item),
        ),
      },
      version: bundle.catalogue.version,
      isCurrent: input.isCurrent,
    }
  } catch (error) {
    console.warn('Built-in skill preparation failed', error)
    throw new Error(`${BUILT_IN_SKILLS_FAILURE} ${input.providerHome}: ${String(error)}`, {
      cause: error,
    })
  }
}
