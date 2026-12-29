import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { SKILL_TREE_NAMES, skillTreeStateDigest, readStateEntry } from './skill-tree-state.mjs'
import { requireEvidence, sha256 } from './upgrade-evidence.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export async function recoveryCopies(workspace, { digestFiles = true, digestFile } = {}) {
  const backups = join(workspace, 'backups')
  if (!existsSync(backups)) return []
  const records = []
  const folders = readdirSync(backups, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  for (const folder of folders) {
    const inside = join(backups, folder)
    let manifest = null
    try {
      manifest = JSON.parse(readFileSync(join(inside, 'manifest.json'), 'utf8'))
    } catch {
      /* An unfinished copy has no readable manifest. */
    }
    let digest = null
    if (digestFiles) {
      try {
        const hashes = []
        const names = readdirSync(inside, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isFile() || (entry.isDirectory() && SKILL_TREE_NAMES.includes(entry.name)),
          )
          .map((entry) => entry.name)
          .sort()
        for (const name of names) {
          const path = join(inside, name)
          const hash = SKILL_TREE_NAMES.includes(name)
            ? sha256(readStateEntry(path))
            : await digestFile(path)
          hashes.push(`${name} ${hash}`)
        }
        digest = sha256(hashes.join('\n'))
      } catch {
        /* An unreadable copy remains changed in the comparison. */
      }
    }
    records.push({ folder, manifest, digest })
  }
  return records
}

export function copiesSince(before, after, version) {
  const versionOn = ({ manifest }) => {
    const version = manifest?.madeBy?.appVersion
    return typeof version === 'string' && version !== '' ? version : null
  }
  const folder = (copy) => copy.folder
  const was = new Map(before.map((copy) => [copy.folder, copy]))
  const is = new Map(after.map((copy) => [copy.folder, copy]))
  const added = after.filter((copy) => !was.has(copy.folder))
  const since = {
    made: added.filter((copy) => versionOn(copy) === version).map(folder),
    others: added
      .filter((copy) => versionOn(copy) !== null && versionOn(copy) !== version)
      .map(folder),
    unread: added.filter((copy) => versionOn(copy) === null).map(folder),
    gone: before.filter((copy) => !is.has(copy.folder)).map(folder),
    changed: before
      .filter((copy) => is.has(copy.folder))
      .filter((copy) => {
        const now = is.get(copy.folder).digest
        return typeof now !== 'string' || now !== copy.digest
      })
      .map(folder),
  }
  return { ...since, same: Object.values(since).every((folders) => folders.length === 0) }
}

/** The state files a restore puts back, which a copy's record names: a test holds this to the app. */
export const RESTORED_STATE_FILES = [
  ...SKILL_TREE_NAMES,
  'skills-conversion.json',
  'drafts.json',
  'archived.json',
  'assistant.json',
  'profile-execution.json',
]

export function verifyCheckpoint(manifest, files, expected) {
  requireEvidence(
    manifest?.format === 'brobot-checkpoint' && manifest.version === 1 && UUID.test(manifest.id),
    'The copy has no valid identity or format.',
  )
  requireEvidence(
    manifest.id === expected.folder,
    `The copy in folder ${String(expected.folder)} says it is ${manifest.id}.`,
  )
  requireEvidence(
    UUID.test(manifest.workspaceId ?? '') && manifest.workspaceId === expected.workspaceId,
    `The copy is for workspace ${String(manifest.workspaceId)}, not this one (${String(expected.workspaceId)}).`,
  )
  requireEvidence(
    manifest.reason === expected.reason && !Number.isNaN(Date.parse(manifest.createdAt)),
    `The copy's reason is ${String(manifest.reason)}, not ${expected.reason}.`,
  )
  requireEvidence(
    manifest.madeBy?.appVersion === expected.version && manifest.madeBy?.build === expected.build,
    `The copy was made by ${JSON.stringify(manifest.madeBy)}, not the candidate.`,
  )
  requireEvidence(manifest.database?.file === 'database.sqlite', 'The copy names another database.')
  const bytesMatch = (name, entry) => {
    const bytes = files[name]
    if (SKILL_TREE_NAMES.includes(name)) {
      requireEvidence(bytes !== undefined, `The copy does not hold ${name}.`)
      const tree = skillTreeStateDigest(bytes)
      requireEvidence(
        tree.bytes === entry.bytes && tree.sha256 === entry.sha256,
        `The copy changed ${name}.`,
      )
      return
    }
    requireEvidence(
      bytes !== undefined && bytes.length === entry.bytes && sha256(bytes) === entry.sha256,
      `The copy's ${name} is not the one its manifest describes.`,
    )
  }
  if (expected.databaseDigest) {
    requireEvidence(
      /^[0-9a-f]{64}$/.test(expected.databaseDigest.sha256) &&
        expected.databaseDigest.bytes === manifest.database.bytes &&
        expected.databaseDigest.sha256 === manifest.database.sha256,
      'The streamed database identity does not match the completed manifest.',
    )
  } else bytesMatch('database.sqlite', manifest.database)
  requireEvidence(
    isDeepStrictEqual(manifest.database.migrations, expected.lineage),
    "The copy's migration lineage is not the beta's.",
  )
  // The copy holds every state file that was there. Its record names those a restore puts back;
  // an earlier release's record also names the others.
  const listed = new Map((manifest.files ?? []).map((one) => [one.name, one]))
  requireEvidence(listed.size === (manifest.files ?? []).length, 'The copy lists a file twice.')
  requireEvidence(
    [...listed.keys()].every((name) => expected.stateFiles.includes(name)),
    `The copy lists ${[...listed.keys()].join(', ')}; the candidate's registry is ${expected.stateFiles.join(', ')}.`,
  )
  for (const name of expected.stateFiles) {
    const baseline = expected.state[name]
    const file = listed.get(name)
    const was = baseline !== undefined
    if (file) {
      requireEvidence(
        file.present === was,
        `The copy says ${name} was ${file.present ? 'present' : 'absent'}; the beta left it ${was ? 'present' : 'absent'}.`,
      )
    } else {
      requireEvidence(
        !was || !RESTORED_STATE_FILES.includes(name),
        `The copy does not list ${name}, which a restore puts back.`,
      )
    }
    if (!was) {
      requireEvidence(files[name] === undefined, `The copy holds ${name}, which was not there.`)
      continue
    }
    if (file) bytesMatch(name, file)
    requireEvidence(
      files[name] !== undefined && Buffer.from(baseline).equals(Buffer.from(files[name])),
      `The copy changed ${name}.`,
    )
  }
  return {
    id: manifest.id,
    workspaceId: manifest.workspaceId,
    reason: manifest.reason,
    madeBy: manifest.madeBy,
  }
}
