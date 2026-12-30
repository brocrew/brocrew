import { isRecord } from '../shared/records.js'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { privateFolder } from '../privatePaths.js'
import type { CreatedBy, HelperSwitch, ProfileRecord, SharedProfileAccess } from './sharedTypes.js'
import { writeAtomicallySync } from '../../../shared/atomic-file.js'
export const PROFILE_NAME = /^[a-z0-9-]{1,32}$/
interface ProfileFlags {
  enabled: boolean
  allowExtensions: boolean
  allowSettings: boolean
  allowSync: boolean
}
export const FLAG_NAMES = ['enabled', 'allowExtensions', 'allowSettings', 'allowSync'] as const
export const DESCRIPTION_MAX = 500
// eslint-disable-next-line no-control-regex -- Refuse control characters in profile labels.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/
export function checkDescription(value: unknown): string {
  if (typeof value !== 'string') throw new ProfileStoreError('the description must be text')
  const text = value.trim()
  if (text.length > DESCRIPTION_MAX)
    throw new ProfileStoreError(`the description is longer than ${DESCRIPTION_MAX} characters`)
  if (CONTROL.test(text)) throw new ProfileStoreError('the description must be plain text')
  return text
}
export class ProfileStoreError extends Error {}
export class ProfileInUseElsewhereError extends ProfileStoreError {
  readonly transient = true
  constructor(
    readonly label: string,
    profile?: string,
    hostPid?: number,
  ) {
    super(
      `Chrome profile${profile === undefined ? '' : ` "${profile}"`} is in use in ${label === 'the default workspaces' ? label : `the ${label} workspace`} right now. ${hostPid === undefined ? '' : `Recorded plugin host PID: ${hostPid}. `}Use another profile, or ask the person to close the owning profile's browser there. You can retry after the owning profile's browser closes. A new window cannot bypass this owner.`,
    )
  }
}
export const RENAME_ERRORS = {
  invalid: 'Profile name must be 1–60 characters.',
  duplicate: 'Another profile already uses that name.',
  deleting: 'This profile is being deleted. Try again after deletion finishes.',
} as const
export function checkDisplayName(value: unknown): string {
  if (typeof value !== 'string') throw new ProfileStoreError(RENAME_ERRORS.invalid)
  const text = value.trim()
  if ([...text].length < 1 || [...text].length > 60 || CONTROL.test(text))
    throw new ProfileStoreError(RENAME_ERRORS.invalid)
  return text
}
/** A workspace's name as others read it. */
export const displayLabel = (s: string) =>
  Array.from(
    s
      .normalize('NFC')
      .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim(),
  )
    .slice(0, 80)
    .join('') || 'another'
export const displayNameOf = (p: Pick<ProfileRecord, 'name' | 'displayName'>): string =>
  p.displayName ?? p.name
export function checkDisplayNameAvailable(
  profiles: ProfileRecord[],
  name: string,
  label: string,
): void {
  if (
    profiles.some((p) => p.name !== name && displayNameOf(p).toLowerCase() === label.toLowerCase())
  )
    throw new ProfileStoreError(RENAME_ERRORS.duplicate)
}
export interface ProfileStore {
  shared?: SharedProfileAccess
  list(): ProfileRecord[]
  get(name: string): ProfileRecord | undefined
  dirOf(name: string): string
  create(
    name: string,
    createdBy: CreatedBy,
    opts?: {
      temporary?: boolean
      description?: string
    },
  ): ProfileRecord
  rename(name: string, newName: string): ProfileRecord
  setDescription(name: string, description: string): ProfileRecord
  setFlags(name: string, flags: Partial<ProfileFlags>): ProfileRecord
  setHelper(name: string, helper: HelperSwitch): ProfileRecord
  remove(name: string): void
  /** Sites the person keeps closed in every profile. */
  blockedSites(): string[]
  setBlockedSite(site: string, blocked: boolean): void
}
export function isProfileName(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_NAME.test(value)
}
/**
 * Sync and extensions are on by default, except in temporary profiles. Profiles made before that
 * were switched on once, and profiles.json records it, so a person's later choice to turn either
 * off is kept.
 */
export const DEFAULTS_VERSION = 2
export function createProfileStore(opts: {
  home: string
  now?: () => Date
  scopedAuthorization?: boolean
}): ProfileStore {
  const now = opts.now ?? (() => new Date())
  const file = path.join(opts.home, 'profiles.json')
  const profilesDir = path.join(opts.home, 'profiles')
  privateFolder(opts.home, profilesDir, true)
  const readFile = (): { defaults: number; profiles: ProfileRecord[] } => {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        return { defaults: DEFAULTS_VERSION, profiles: [] }
      throw new ProfileStoreError('profiles.json cannot be read')
    }
    try {
      const parsed = JSON.parse(text) as {
        defaults?: unknown
        profiles?: unknown
      }
      if (!parsed || !Array.isArray(parsed.profiles)) throw new Error('shape')
      const defaults = Number.isSafeInteger(parsed.defaults) ? (parsed.defaults as number) : 1
      const profiles: ProfileRecord[] = parsed.profiles
        .filter((p): p is ProfileRecord => isRecord(p) && isProfileName(p.name))
        .map((p) => ({
          ...(typeof p.authorizationEpoch === 'string'
            ? { authorizationEpoch: p.authorizationEpoch }
            : {}),
          name: p.name,
          ...(typeof p.displayName === 'string'
            ? { displayName: checkDisplayName(p.displayName) }
            : {}),
          ...(p.deleting === true ? { deleting: true } : {}),
          enabled: p.enabled === true,
          allowExtensions: p.allowExtensions === true,
          allowSettings: p.allowSettings === true,
          allowSync: p.allowSync === true,
          createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
          createdBy: p.createdBy === 'panel' ? 'panel' : 'agent',
          description:
            typeof p.description === 'string' ? p.description.slice(0, DESCRIPTION_MAX) : '',
          temporary: p.temporary === true,
          helper: p.helper === 'off' || p.helper === 'turning-on' ? p.helper : 'on',
        }))
      return { defaults, profiles }
    } catch {
      throw new ProfileStoreError('profiles.json is not valid')
    }
  }
  const read = (): ProfileRecord[] => readFile().profiles
  const write = (profiles: ProfileRecord[]): void => {
    writeAtomicallySync(
      file,
      JSON.stringify({ defaults: DEFAULTS_VERSION, profiles }, null, 2) + '\n',
    )
  }
  try {
    const stored = readFile()
    if (stored.defaults < DEFAULTS_VERSION)
      write(
        stored.profiles.map((p) =>
          p.temporary ? p : { ...p, allowExtensions: true, allowSync: true },
        ),
      )
  } catch (error) {
    // An unreadable file is reported by the calls that read it, as before.
    if (!(error instanceof ProfileStoreError)) throw error
  }
  const must = (
    name: string,
  ): {
    all: ProfileRecord[]
    index: number
  } => {
    const all = read()
    const index = all.findIndex((p) => p.name === name)
    if (index < 0) throw new ProfileStoreError(`profile "${name}" does not exist`)
    return { all, index }
  }
  const dirOf = (name: string): string => {
    if (!isProfileName(name))
      throw new ProfileStoreError('profile names are 1-32 characters of a-z, 0-9 and dash')
    privateFolder(opts.home, profilesDir)
    return privateFolder(profilesDir, path.join(profilesDir, name))
  }
  return {
    list: read,
    get: (name) => read().find((p) => p.name === name),
    dirOf,
    create(name, createdBy, createOpts = {}) {
      const dir = dirOf(name)
      const description =
        createOpts.description === undefined ? '' : checkDescription(createOpts.description)
      const temporary = createOpts.temporary === true
      const all = read()
      if (all.some((p) => p.name === name))
        throw new ProfileStoreError(`profile "${name}" already exists`)
      const record: ProfileRecord = {
        name,
        enabled: temporary,
        allowExtensions: !temporary,
        allowSettings: false,
        allowSync: !temporary,
        createdAt: now().toISOString(),
        createdBy,
        description,
        temporary,
        helper: 'on',
      }
      privateFolder(profilesDir, dir, true)
      write([...all, record])
      return record
    },
    setFlags(name, flags) {
      const { all, index } = must(name)
      const next = {
        ...all[index],
        ...(opts.scopedAuthorization ? { authorizationEpoch: randomUUID() } : {}),
      }
      for (const f of FLAG_NAMES) if (typeof flags[f] === 'boolean') next[f] = flags[f] as boolean
      all[index] = next
      write(all)
      return all[index]
    },
    setHelper(name, helper) {
      const { all, index } = must(name)
      all[index] = { ...all[index], helper }
      write(all)
      return all[index]
    },
    rename(name, newName) {
      const text = checkDisplayName(newName)
      const { all, index } = must(name)
      if (all[index].deleting) throw new ProfileStoreError(RENAME_ERRORS.deleting)
      checkDisplayNameAvailable(all, name, text)
      all[index] = { ...all[index], displayName: text }
      write(all)
      return all[index]
    },
    setDescription(name, description) {
      const text = checkDescription(description)
      const { all, index } = must(name)
      all[index] = { ...all[index], description: text }
      write(all)
      return all[index]
    },
    remove(name) {
      const { all, index } = must(name)
      const dir = dirOf(name)
      // Keep the name reserved if disk removal fails, so old sign-ins cannot be reused.
      all[index] = { ...all[index], deleting: true }
      write(all)
      fs.rmSync(dir, { recursive: true, force: true })
      all.splice(index, 1)
      write(all)
    },
    // The list lies in the folder the workspaces share, which the app always gives this plugin.
    blockedSites: () => [],
    setBlockedSite() {
      throw new ProfileStoreError('Blocked sites need the shared Chrome folder.')
    },
  }
}
