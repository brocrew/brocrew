// 695-visible: these checks read the visible journey's results; this module never launches it.
import { lstatSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { requireEvidence, STATE_FILES } from './lib/mac-update-test.mjs'

export function candidateNames(version) {
  return [
    `BroCrew-${version}-arm64.dmg`,
    `BroCrew-${version}-arm64.dmg.blockmap`,
    `BroCrew-${version}-arm64-mac.zip`,
    `BroCrew-${version}-arm64-mac.zip.blockmap`,
    'latest-mac.yml',
  ]
}

export function publicFeedUnchanged(text) {
  const fields = Object.fromEntries(
    text
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const at = line.indexOf(':')
        return [line.slice(0, at), line.slice(at + 1).trim()]
      }),
  )
  requireEvidence(
    fields.owner === 'brocrew' &&
      fields.repo === 'brocrew' &&
      fields.provider === 'github' &&
      fields.private === undefined &&
      fields.url === undefined,
    'The app does not retain its public GitHub feed.',
  )
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function settingFieldsChanged(before, after) {
  const fields = []
  const visit = (oldValue, newValue, path = '') => {
    if (isDeepStrictEqual(oldValue, newValue)) return
    if (record(oldValue) && record(newValue)) {
      for (const key of [...new Set([...Object.keys(oldValue), ...Object.keys(newValue)])].sort()) {
        const next = `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
        if (!Object.hasOwn(oldValue, key)) fields.push({ path: next, change: 'added' })
        else if (!Object.hasOwn(newValue, key)) fields.push({ path: next, change: 'removed' })
        else visit(oldValue[key], newValue[key], next)
      }
    } else fields.push({ path: path || '/', change: 'changed' })
  }
  visit(before, after)
  return { changedFieldCount: fields.length, changedFields: fields.slice(0, 100) }
}

/**
 * Every earlier computer setting kept as it was. Window places are the exception: a predecessor
 * that already keeps them may see them move or resize, and workspaces may be added, but a kept
 * workspace's place must not be lost; every place must stay valid.
 */
export function computerSettingsKept(beforeBytes, afterBytes, fieldDiffFile) {
  let before, after
  try {
    before = JSON.parse(beforeBytes.toString('utf8'))
    after = JSON.parse(afterBytes.toString('utf8'))
  } catch {
    requireEvidence(false, 'Computer update settings are not valid JSON.')
  }
  if (fieldDiffFile && !beforeBytes.equals(afterBytes))
    try {
      writeFileSync(fieldDiffFile, JSON.stringify(settingFieldsChanged(before, after), null, 2))
    } catch {
      console.error('Settings field diagnostic unavailable.')
    }
  requireEvidence(record(before) && record(after), 'Computer update settings are not objects.')
  requireEvidence(
    record(before.updates) && typeof before.updates.checkAutomatically === 'boolean',
    'The original update choice is missing.',
  )
  for (const key of Object.keys(before))
    if (key !== 'windows')
      requireEvidence(
        Object.hasOwn(after, key) && isDeepStrictEqual(after[key], before[key]),
        `Computer setting changed: ${key}.`,
      )
  requireEvidence(
    !Object.hasOwn(before, 'windows') ||
      (record(after.windows) &&
        Object.keys(record(before.windows) ? before.windows : {}).every((place) =>
          Object.hasOwn(after.windows, place),
        )),
    'A kept window place is missing.',
  )
  requireEvidence(
    Object.keys(after).every((key) => Object.hasOwn(before, key) || key === 'windows'),
    'Computer settings gained an unexpected field.',
  )
  if (Object.hasOwn(after, 'windows')) {
    const windows = after.windows
    requireEvidence(
      record(windows) && Object.keys(windows).length > 0,
      'Window placement is invalid.',
    )
    for (const kept of Object.values(windows)) {
      requireEvidence(record(kept), 'Window placement is invalid.')
      // A window that fills its screen says how, beside its own size.
      const { filled, ...place } = kept
      requireEvidence(
        isDeepStrictEqual(Object.keys(place).sort(), ['height', 'width', 'x', 'y']) &&
          ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(place[key])) &&
          place.width > 0 &&
          place.height > 0 &&
          [undefined, 'maximized', 'fullscreen'].includes(filled),
        'Window placement is invalid.',
      )
    }
  }
}

export function nativeRestartRecorded(stdout, stderr, version, updateNow) {
  const installChosen =
    updateNow === undefined
      ? stdout.includes(`updates: restarting to install ${version}`)
      : isDeepStrictEqual(updateNow.recorded, {
          executable: updateNow.executable,
          version,
          folders: [updateNow.folder],
        })
  requireEvidence(
    installChosen &&
      /BroCrew shut down in \d+ms/.test(stderr) &&
      [
        'close its sessions',
        'keep its unsent drafts',
        'drain its archive work',
        'close its database',
      ].every((step) => stderr.includes(step) && !stderr.includes(`BroCrew failed to ${step}:`)),
    'The native restart did not record the install choice and normal A shutdown.',
  )
}

function permissionInventory(folder) {
  const entries = []
  function walk(path, relative) {
    const stat = lstatSync(path)
    requireEvidence(
      !stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()),
      'Fixture permission inventory contains a link or special file.',
    )
    entries.push({ path: relative, directory: stat.isDirectory(), mode: stat.mode & 0o777 })
    if (stat.isDirectory())
      for (const name of readdirSync(path).sort())
        walk(join(path, name), relative ? `${relative}/${name}` : name)
  }
  walk(folder, '')
  return entries
}

export function permissionsKept(before, after) {
  const current = new Map(after.map((entry) => [entry.path, entry]))
  for (const entry of before)
    requireEvidence(
      isDeepStrictEqual(current.get(entry.path), entry),
      `Fixture permissions changed: ${entry.path}.`,
    )
}

export function fixturePermissions(folder, nativeNames = []) {
  const result = [{ path: '', directory: true, mode: lstatSync(folder).mode & 0o777 }]
  const existing = new Set(readdirSync(folder))
  for (const name of [...STATE_FILES, 'brobot2.sqlite', 'api-keys.json']) {
    if (!existing.has(name)) continue
    for (const entry of permissionInventory(join(folder, name)))
      result.push({ ...entry, path: entry.path ? `${name}/${entry.path}` : name })
  }
  for (const name of nativeNames) {
    const stat = lstatSync(join(folder, name))
    requireEvidence(stat.isFile() && !stat.isSymbolicLink(), 'A native transcript is not a file.')
    result.push({ path: name, directory: false, mode: stat.mode & 0o777 })
  }
  return result
}

export function registriesKept(before, after, workspacePaths) {
  const normalize = (book) => {
    requireEvidence(
      book?.version === 1 && Array.isArray(book.workspaces),
      'Invalid packaged workspace registry.',
    )
    requireEvidence(
      new Set(book.workspaces.map((row) => row.path)).size === book.workspaces.length,
      'Duplicate packaged workspace registry row.',
    )
    for (const path of workspacePaths)
      requireEvidence(
        book.workspaces.some((row) => row.path === path),
        'A required workspace is missing from the registry.',
      )
    return {
      ...book,
      workspaces: book.workspaces
        .map((row) => {
          if (!workspacePaths.includes(row.path)) return row
          requireEvidence(
            Number.isFinite(row.lastOpenedAt),
            'Workspace last-opened timestamp is invalid.',
          )
          return { ...row, lastOpenedAt: 0 }
        })
        .sort((left, right) => left.path.localeCompare(right.path)),
    }
  }
  requireEvidence(
    isDeepStrictEqual(normalize(before), normalize(after)),
    'Packaged workspace registry changed beyond the three reopened timestamps.',
  )
}

export function assertThreeWorkspaceStates(records, expected, app, version, source) {
  requireEvidence(
    records.length === 3 &&
      new Set(records.map((one) => one.pid)).size === 3 &&
      new Set(records.map((one) => one.path)).size === 3,
    'Three distinct concurrent workspace processes and paths are required.',
  )
  for (const workspace of expected) {
    const record = records.find((one) => one.name === workspace.name)
    requireEvidence(
      record &&
        record.path === workspace.data &&
        record.version === version &&
        record.source === source &&
        record.dirty === false &&
        record.command.startsWith(`${app}/Contents/MacOS/BroCrew `),
      'A concurrent workspace has a different app, version, source, clean build stamp or path.',
    )
  }
}
