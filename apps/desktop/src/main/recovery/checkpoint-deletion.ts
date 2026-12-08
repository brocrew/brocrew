import { basename, dirname, join } from 'node:path'
import { parseManifest, type CheckpointManifest } from './contract'
import {
  errorCode,
  readTextOrNull,
  retrying,
  syncFolder,
  writeAtomically,
  type RecoveryFs,
  type RecoveryStats,
} from './files'
import {
  backupsDir,
  checkpointDir,
  COPY_FILE,
  MANIFEST_FILE,
  UNFINISHED_FILE,
  familyOf,
  isUuid,
} from './layout'
import { APP_STATE_FILES } from './state-files'

const DELETION_FILE = 'deletion.json'
const MAX_TREE_DEPTH = 32
const COPIED_TREES: readonly string[] = ['skills', 'skills-off']
// Disk records never contribute names to this list. Leave the large database until last.
const FIXED_FILES = [
  ...APP_STATE_FILES.filter((file) => file.kind !== 'tree').map((file) => file.name),
  MANIFEST_FILE,
  DELETION_FILE,
  ...familyOf(COPY_FILE).slice(1),
  COPY_FILE,
  UNFINISHED_FILE,
]
const ALLOWED = new Set([...FIXED_FILES, ...COPIED_TREES])
const CAPTURE_STAGING = /^\.copy-[A-Za-z0-9]{6}$/

/** Progress/visibility metadata, not permission to delete anything beyond the fixed names. */
export interface CheckpointDeletion {
  readonly format: 'brocrew-recovery-delete'
  readonly version: 3
  readonly manifest: CheckpointManifest
}
const failed = (): Error => new Error('The recovery copy deletion could not be finished.')
const safeChild = (name: string): boolean =>
  name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name)
async function statOrNull(path: string, fs: RecoveryFs): Promise<RecoveryStats | null> {
  try {
    return await fs.lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}
async function copyRoot(userData: string, folder: string, fs: RecoveryFs): Promise<void> {
  const name = basename(folder)
  if (dirname(folder) !== backupsDir(userData) || !isUuid(name.replace(/^deleting-/, '')))
    throw failed()
  const stats = await statOrNull(folder, fs)
  if (stats && (stats.isSymbolicLink() || !stats.isDirectory())) throw failed()
}

/** A bounded walk is allowed only below the two literal copied skill roots. Never read payloads. */
async function tree(path: string, fs: RecoveryFs, remove: boolean, depth = 0): Promise<number> {
  if (depth > MAX_TREE_DEPTH) {
    if (remove) throw failed()
    return 0
  }
  const stats = await statOrNull(path, fs)
  if (!stats) return 0
  if (stats.isSymbolicLink() || stats.isFile()) {
    if (remove) await retrying(() => fs.unlink(path))
    return stats.isSymbolicLink() ? 0 : stats.size
  }
  if (!stats.isDirectory()) {
    if (remove) throw failed()
    return 0
  }
  let bytes = 0
  for (const name of await fs.readdir(path)) {
    if (!safeChild(name)) throw failed()
    bytes += await tree(join(path, name), fs, remove, depth + 1)
  }
  if (remove) await retrying(() => fs.rmdir(path))
  return bytes
}

async function removeEntry(folder: string, name: string, fs: RecoveryFs): Promise<void> {
  const path = join(folder, name)
  if (COPIED_TREES.includes(name)) {
    await tree(path, fs, true)
    return
  }
  const stats = await statOrNull(path, fs)
  if (!stats) return
  if (stats.isSymbolicLink() || !stats.isFile()) throw failed()
  await retrying(() => fs.unlink(path))
}

/** Also used while retrying a failed state-file copy. No caller-supplied file allowlist. */
export async function removeCheckpointEntry(
  userData: string,
  folder: string,
  name: string,
  fs: RecoveryFs,
): Promise<void> {
  if (!ALLOWED.has(name)) throw failed()
  await copyRoot(userData, folder, fs)
  if (!(await statOrNull(folder, fs))) return
  await removeEntry(folder, name, fs)
}

/** Unknown top-level entries are untouched; final rmdir also catches additions after enumeration. */
export async function removeCheckpointCopy(
  userData: string,
  folder: string,
  fs: RecoveryFs,
): Promise<void> {
  await copyRoot(userData, folder, fs)
  if (!(await statOrNull(folder, fs))) return
  const staging = await captureStagingFolders(userData, folder, fs)
  if ((await fs.readdir(folder)).some((name) => !ALLOWED.has(name) && !staging.includes(name)))
    throw failed()
  for (const name of FIXED_FILES.filter(
    (name) => ![MANIFEST_FILE, COPY_FILE, UNFINISHED_FILE].includes(name),
  ))
    await removeEntry(folder, name, fs)
  for (const name of COPIED_TREES) await removeEntry(folder, name, fs)
  for (const name of staging) {
    const path = join(folder, name)
    if (await statOrNull(join(path, 'copy'), fs))
      await retrying(() => fs.unlink(join(path, 'copy')))
    await retrying(() => fs.rmdir(path))
  }
  for (const name of [MANIFEST_FILE, COPY_FILE, UNFINISHED_FILE])
    await removeEntry(folder, name, fs)
  await retrying(() => fs.rmdir(folder))
  await syncFolder(backupsDir(userData), fs)
}

/** Old inventories are ignored: they can mark progress, but cannot grant paths or traversal. */
export async function readCheckpointDeletion(
  userData: string,
  workspaceId: string | null,
  fs: RecoveryFs,
): Promise<CheckpointDeletion | null> {
  const path = join(backupsDir(userData), DELETION_FILE)
  const stats = await statOrNull(path, fs)
  if (!stats) return null
  if (!stats.isFile() || stats.size > 64 * 1024 * 1024) throw failed()
  const text = await readTextOrNull(path, fs)
  if (text === null) return null
  const raw = JSON.parse(text)
  const manifest = parseManifest(JSON.stringify(raw?.manifest ?? null))
  if (
    raw?.format !== 'brocrew-recovery-delete' ||
    ![1, 2, 3].includes(raw.version) ||
    !manifest.ok ||
    manifest.value.workspaceId !== workspaceId
  )
    throw failed()
  return { format: 'brocrew-recovery-delete', version: 3, manifest: manifest.value }
}

export async function deletionRemnant(
  userData: string,
  deletion: CheckpointDeletion,
  fs: RecoveryFs,
): Promise<{ folder: string; bytes: number } | null> {
  const original = checkpointDir(userData, deletion.manifest.id)
  const removing = join(backupsDir(userData), `deleting-${deletion.manifest.id}`)
  await copyRoot(userData, original, fs)
  await copyRoot(userData, removing, fs)
  const before = await statOrNull(original, fs)
  const after = await statOrNull(removing, fs)
  if (before && after) throw failed()
  if (!before && !after) return null
  const folder = after ? removing : original
  return { folder, bytes: await checkpointFileBytes(userData, folder, fs) }
}

/** File lengths to estimate retirement, never allocated or guaranteed freed bytes. */
export async function checkpointFileBytes(
  userData: string,
  folder: string,
  fs: RecoveryFs,
): Promise<number> {
  await copyRoot(userData, folder, fs)
  let bytes = 0
  for (const name of FIXED_FILES.filter(
    (name) => ![MANIFEST_FILE, UNFINISHED_FILE, DELETION_FILE].includes(name),
  )) {
    const one = await statOrNull(join(folder, name), fs)
    if (one?.isFile() && !one.isSymbolicLink()) bytes += one.size
  }
  for (const name of COPIED_TREES) bytes += await tree(join(folder, name), fs, false)
  for (const name of await captureStagingFolders(userData, folder, fs))
    bytes += (await statOrNull(join(folder, name, 'copy'), fs))?.size ?? 0
  return bytes
}

/** A killed historical cp-c may leave only its literal staging file in a marked capture. */
export async function captureStagingFolders(
  userData: string,
  folder: string,
  fs: RecoveryFs,
): Promise<string[]> {
  await copyRoot(userData, folder, fs)
  const names = (await fs.readdir(folder)).filter((name) => CAPTURE_STAGING.test(name))
  if (names.length === 0) return []
  const marker = await statOrNull(join(folder, UNFINISHED_FILE), fs)
  if (
    !marker?.isFile() ||
    marker.isSymbolicLink() ||
    (await statOrNull(join(folder, MANIFEST_FILE), fs))
  )
    throw failed()
  for (const name of names) {
    const path = join(folder, name)
    const stats = await fs.lstat(path)
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw failed()
    if ((await fs.readdir(path)).some((entry) => entry !== 'copy')) throw failed()
    const file = await statOrNull(join(path, 'copy'), fs)
    if (file && (!file.isFile() || file.isSymbolicLink())) throw failed()
  }
  return names
}

/** Called after the existing initial ownership, intact-copy and personal-file checks. */
export async function beginCheckpointDeletion(
  userData: string,
  copy: { folder: string; manifest: CheckpointManifest },
  fs: RecoveryFs,
): Promise<CheckpointDeletion> {
  const removing = join(backupsDir(userData), `deleting-${copy.manifest.id}`)
  await copyRoot(userData, copy.folder, fs)
  await copyRoot(userData, removing, fs)
  if (await statOrNull(removing, fs)) throw failed()
  const deletion: CheckpointDeletion = {
    format: 'brocrew-recovery-delete',
    version: 3,
    manifest: copy.manifest,
  }
  await writeAtomically(
    join(backupsDir(userData), DELETION_FILE),
    JSON.stringify(deletion) + '\n',
    fs,
  )
  return deletion
}

export async function finishCheckpointDeletion(
  userData: string,
  deletion: CheckpointDeletion,
  fs: RecoveryFs,
): Promise<boolean> {
  const remnant = await deletionRemnant(userData, deletion, fs)
  if (!remnant) return false
  // Refuse a pre-existing personal addition before even renaming its folder.
  if ((await fs.readdir(remnant.folder)).some((name) => !ALLOWED.has(name))) throw failed()
  const removing = join(backupsDir(userData), `deleting-${deletion.manifest.id}`)
  if (remnant.folder !== removing) {
    await retrying(() => fs.rename(remnant.folder, removing))
    await syncFolder(backupsDir(userData), fs)
  }
  await removeCheckpointCopy(userData, removing, fs)
  return true
}
