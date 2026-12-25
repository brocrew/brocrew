import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { access, lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { providerSchema, type Provider } from '@brobot2/shared'
import {
  DEFAULT_PROFILE_ID,
  PATH_SEGMENT_RULE,
  isPathSegment,
  profileAlreadyNamed,
} from '../shared/runtime-ipc'
import { isPathSegmentShape } from '../shared/profile-name'

/**
 * Where profiles live on disk (`<userData>/provider-homes/default/<profileId>/<provider>`) and
 * which profiles a caller may name. Containment is enforced against `provider-homes`.
 */

/** The managed root directory name under Electron's `userData`. */
export const PROVIDER_HOMES_DIRNAME = 'provider-homes'

/**
 * The one folder every provider home lives in. The name is historical; changing it would leave
 * existing homes behind.
 */
export const HOME_FOLDER = 'default'

export { DEFAULT_PROFILE_ID }

export interface ProviderHomeIdentity {
  profileId: string
  provider: Provider
}

/** The root every provider home must live under. */
export function providerHomesRoot(userData: string): string {
  return join(userData, PROVIDER_HOMES_DIRNAME)
}

/**
 * Ids become path segments. Provisioning checks containment again; this gives a bad id a clear
 * error.
 */
function assertPathSegment(label: string, value: string): void {
  if (!isPathSegment(value)) {
    throw new Error(`invalid ${label} "${value}": expected ${PATH_SEGMENT_RULE}`)
  }
}

/**
 * A profile's own folder: its provider homes, saved methods and default working place. Provisions
 * nothing.
 */
export function profileHome(userData: string, profileId: string): string {
  assertPathSegment('profileId', profileId)
  return join(providerHomesRoot(userData), HOME_FOLDER, profileId)
}

export const SAVED_METHODS_FOLDER = 'runbooks'

/** Shared by a profile's Claude and Codex homes. */
export function savedMethodsFolder(userData: string, profileId: string): string {
  return join(profileHome(userData, profileId), SAVED_METHODS_FOLDER)
}

/** A home that exists on disk, and the identity the path itself says it belongs to. */
export interface ExistingProviderHome extends ProviderHomeIdentity {
  path: string
}

/**
 * The provider homes on disk, with the identity each path states, so an adopted conversation is
 * recorded under the profile it really lives in. Only {@link HOME_FOLDER} is read: a home elsewhere
 * could not be resumed from the record.
 */
export function listProviderHomes(userData: string): ExistingProviderHome[] {
  const root = join(providerHomesRoot(userData), HOME_FOLDER)
  if (!existsSync(root)) return []

  const homes: ExistingProviderHome[] = []
  for (const profileId of subdirectories(root)) {
    if (!isPathSegmentShape(profileId)) continue
    const profile = join(root, profileId)
    for (const provider of subdirectories(profile)) {
      const parsed = providerSchema.safeParse(provider)
      if (!parsed.success) continue
      homes.push({ profileId, provider: parsed.data, path: join(profile, provider) })
    }
  }
  return homes
}

function subdirectories(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

/**
 * Every profile a person can choose, {@link DEFAULT_PROFILE_ID} first.
 *
 * There is no registry: a profile is its folder, so the list is the directory listing. The default
 * is listed even before its folder exists. A profile whose folder was deleted drops out, though its
 * recorded sessions still resume.
 */
export function listProfileIds(userData: string, provider?: Provider): string[] {
  const { root, kinds } = whereProfilesAre(userData, provider)
  // One look at each profile's own provider folder, not a listing of the profile.
  const found = existsSync(root)
    ? subdirectories(root).filter(
        (profileId) =>
          mayBeAProfile(profileId) &&
          kinds.some((kind) => isADirectory(join(root, profileId, kind))),
      )
    : []
  return inProfileOrder(found)
}

/**
 * {@link listProfileIds}' answer, read with the disk work off the main thread (1323): the agent list
 * reads it each time, and a slow disk froze the window for over a second. The same looks, the same
 * failure on a folder the app cannot read (the first in profile order), the same order.
 */
export async function readProfileIds(userData: string, provider?: Provider): Promise<string[]> {
  const { root, kinds } = whereProfilesAre(userData, provider)
  if (!(await isThere(root))) return inProfileOrder([])
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && mayBeAProfile(entry.name))
    .map((entry) => entry.name)
  const looks = await Promise.allSettled(
    names.map(async (profileId) => {
      // One kind after another, as `some` stops at the first home.
      for (const kind of kinds)
        if (await isADirectoryOffMain(join(root, profileId, kind))) return true
      return false
    }),
  )
  const found = names.filter((_, index) => {
    const look = looks[index]!
    if (look.status === 'rejected') throw look.reason
    return look.value
  })
  return inProfileOrder(found)
}

function whereProfilesAre(
  userData: string,
  provider?: Provider,
): { root: string; kinds: readonly Provider[] } {
  return {
    root: join(providerHomesRoot(userData), HOME_FOLDER),
    kinds: provider === undefined ? providerSchema.options : [provider],
  }
}

function mayBeAProfile(profileId: string): boolean {
  return profileId !== DEFAULT_PROFILE_ID && isPathSegmentShape(profileId)
}

/** The default first, then code-unit order, so it does not vary with the ICU build. */
function inProfileOrder(found: string[]): string[] {
  return [DEFAULT_PROFILE_ID, ...found.sort()]
}

/** As `existsSync`: any failure to look is "not there". */
async function isThere(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

function isADirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch (error) {
    return notAHome(error)
  }
}

async function isADirectoryOffMain(path: string): Promise<boolean> {
  return lstat(path).then((stats) => stats.isDirectory(), notAHome)
}

/** A folder that is not there is not a home; one the app cannot read fails the list, as a listing did. */
function notAHome(error: unknown): false {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOENT' || code === 'ENOTDIR') return false
  throw error
}

/**
 * A launch may not create a second spelling of an existing profile. This guards creation only: on a
 * case-insensitive volume a refusal on resume would strand a conversation recorded under another
 * spelling.
 */
export function assertProfileMayBeCreated(profileId: string, existing: readonly string[]): void {
  const owner = profileAlreadyNamed(profileId, existing)
  if (owner === null || owner === profileId) return
  throw new Error(variantRefusal(profileId, owner))
}

function variantRefusal(profileId: string, owner: string): string {
  return (
    `profile "${profileId}" is the profile "${owner}" spelled differently — ` +
    'a profile is its folder, and these are one folder on a case-insensitive volume ' +
    `and two on a case-sensitive one. Use "${owner}".`
  )
}

/**
 * For a gesture that opens a home by a name from the wire, such as a sign-in check: only an
 * existing profile, spelled as it exists. These provision the folder before asking, so a new
 * spelling would become a second identity over one home. Not enforced in `prepareProviderHome`,
 * which is also the resume path.
 */
export function assertProfileMayBeOpened(profileId: string, existing: readonly string[]): void {
  const owner = profileAlreadyNamed(profileId, existing)
  if (owner === profileId) return
  throw new ProfileUnopenable(
    owner === null
      ? `there is no profile "${profileId}". A profile comes into existence when a conversation ` +
          'is started in it; asking about its sign-in may not create one.'
      : variantRefusal(profileId, owner),
  )
}

/** Its own class so a sign-in check can report this refusal rather than a provider failure. */
export class ProfileUnopenable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProfileUnopenable'
  }
}
