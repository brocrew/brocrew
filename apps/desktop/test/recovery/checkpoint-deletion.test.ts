// Deleting a recovery copy: rename, then remove whole. All data is fictional and temporary.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { buildLineage } from '../../src/main/recovery/database-facts'
import {
  deleteRetainedCopy,
  isIntact,
  listOfferable,
  makeCheckpoint,
  prune,
  recordSuccessfulStart,
  retainedCopyInfo,
} from '../../src/main/recovery/checkpoint'
import { nodeFs } from '../../src/main/recovery/files'
import { checkTheCopyHere } from '../helpers/check-the-copy-here'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function fixture(withTrees = false) {
  const root = mkdtempSync(join(tmpdir(), 'fictional-retention-re-review-'))
  roots.push(root)
  const userData = join(root, 'fictional-workspace')
  mkdirSync(userData)
  const migrations = fileURLToPath(new URL('../../src/main/db/migrations', import.meta.url))
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  try {
    applyMigrations(db, migrations)
  } finally {
    db.close()
  }
  writeFileSync(join(userData, 'drafts.json'), '{"draft":"fictional only"}')
  if (withTrees)
    for (const name of ['skills', 'skills-off']) {
      mkdirSync(join(userData, name))
      writeFileSync(join(userData, name, 'my-notes.txt'), 'fictional app-copied skill content')
    }
  const lineage = await buildLineage(migrations)
  const copy = await makeCheckpoint({
    verifyCopy: checkTheCopyHere,
    userData,
    ownership: 'sole',
    appVersion: '0.1.9',
    build: null,
    reason: 'first-start-of-release',
    freeBytes: () => 1_000_000_000,
    log: () => {},
  })
  const options = { ownership: 'sole' as const, currentAppVersion: '0.1.9', warn: () => {} }
  await recordSuccessfulStart(userData, lineage, options)
  return { root, userData, lineage, copy, options }
}

const removing = (userData: string, id: string): string =>
  join(userData, 'backups', `deleting-${id}`)

it('a copy with a .DS_Store or any other file in its folder is deleted', async () => {
  const { userData, lineage, copy, options } = await fixture(true)
  writeFileSync(join(copy.folder, '.DS_Store'), 'Finder')
  writeFileSync(join(copy.folder, 'my-notes.txt'), 'fictional note')
  expect(await deleteRetainedCopy(userData, lineage, copy.manifest.id, options)).toBe(true)
  expect(existsSync(copy.folder)).toBe(false)
  expect(existsSync(removing(userData, copy.manifest.id))).toBe(false)
  expect(await retainedCopyInfo(userData, lineage, options)).toBeNull()
})

it('a link met while deleting is removed, and what it points at is never followed', async () => {
  const { root, userData, lineage, copy, options } = await fixture(true)
  const outside = join(root, 'fictional-personal-folder')
  mkdirSync(outside)
  writeFileSync(join(outside, 'my-notes.txt'), 'fictional personal note')
  symlinkSync(outside, join(copy.folder, 'linked-folder'))
  mkdirSync(join(copy.folder, 'extra', 'inside'), { recursive: true })
  symlinkSync(outside, join(copy.folder, 'extra', 'inside', 'linked'))
  expect(await deleteRetainedCopy(userData, lineage, copy.manifest.id, options)).toBe(true)
  expect(existsSync(copy.folder)).toBe(false)
  expect(readFileSync(join(outside, 'my-notes.txt'), 'utf8')).toBe('fictional personal note')
})

it('a copy folder that is itself a link is unlinked, and its target is left alone', async () => {
  const { root, userData, lineage, copy, options } = await fixture()
  const outside = join(root, 'fictional-personal-folder')
  mkdirSync(outside)
  writeFileSync(join(outside, 'my-notes.txt'), 'fictional personal note')
  const saved = join(root, 'saved-real-copy')
  renameSync(copy.folder, saved)
  symlinkSync(outside, copy.folder)
  await deleteRetainedCopy(userData, lineage, copy.manifest.id, options)
  expect(readFileSync(join(outside, 'my-notes.txt'), 'utf8')).toBe('fictional personal note')
  expect(existsSync(join(saved, 'database.sqlite'))).toBe(true)
})

function cutShort(userData: string, id: string) {
  let held = 0
  return {
    held: () => held,
    fs: {
      ...nodeFs,
      rm: async (path: string, settings?: { recursive?: boolean; force?: boolean }) => {
        if (path === removing(userData, id) && existsSync(path) && ++held === 1) {
          await nodeFs.rm(join(path, 'drafts.json'), { force: true })
          throw Object.assign(new Error('fictional EIO midway through removal'), { code: 'EIO' })
        }
        return nodeFs.rm(path, settings)
      },
    },
  }
}

it('a deletion cut short is not offered, restored or shown, and the next prune finishes it', async () => {
  const { userData, lineage, copy, options } = await fixture()
  const cut = cutShort(userData, copy.manifest.id)
  expect(
    await deleteRetainedCopy(userData, lineage, copy.manifest.id, { ...options, fs: cut.fs }),
  ).toBe(false)
  expect(cut.held()).toBe(1)
  expect(existsSync(copy.folder)).toBe(false)
  expect(existsSync(join(removing(userData, copy.manifest.id), 'database.sqlite'))).toBe(true)
  expect(await listOfferable(userData, lineage)).toEqual([])
  expect(await retainedCopyInfo(userData, lineage, options)).toBeNull()
  expect(await prune(userData, lineage, options)).toEqual([copy.manifest.id])
  expect(existsSync(removing(userData, copy.manifest.id))).toBe(false)
})

it('the sweep removes only deleting-<id> folders directly in backups', async () => {
  const { root, userData, lineage, copy, options } = await fixture()
  const backups = join(userData, 'backups')
  const outside = join(root, 'fictional-personal-folder')
  mkdirSync(outside)
  writeFileSync(join(outside, 'my-notes.txt'), 'fictional personal note')
  const personal = [`deleting-${randomUUID()}-mine`, 'deleting-notes', '20260101-020202']
  for (const name of personal) {
    mkdirSync(join(backups, name))
    writeFileSync(join(backups, name, 'my-notes.txt'), 'fictional personal copy')
  }
  const left = `deleting-${randomUUID()}`
  mkdirSync(join(backups, left, 'inside'), { recursive: true })
  symlinkSync(outside, join(backups, left, 'inside', 'linked'))
  expect(await prune(userData, lineage, options)).toEqual([left.slice('deleting-'.length)])
  expect(existsSync(join(backups, left))).toBe(false)
  for (const name of personal) expect(existsSync(join(backups, name, 'my-notes.txt'))).toBe(true)
  expect(readFileSync(join(outside, 'my-notes.txt'), 'utf8')).toBe('fictional personal note')
  expect(await isIntact(copy)).toBe(true)
})

it('a deletion left half done is finished before the space for a new copy is judged', async () => {
  const { userData, lineage, copy, options } = await fixture()
  const left = removing(userData, copy.manifest.id)
  renameSync(copy.folder, left)
  const seen: boolean[] = []
  await prune(userData, lineage, {
    ...options,
    replacing: true,
    beforeDelete: () => {
      seen.push(existsSync(left))
    },
  })
  expect(seen).toEqual([false])
  expect(existsSync(left)).toBe(false)
})
