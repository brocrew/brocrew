import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, readdir, readlink, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

const PARTS = 2050
const BIG_BYTES = 2 * 1024 ** 3 + 17
const CAPTION = 'Notes du projet — café\n'
const SCRIPT = '#!/bin/sh\nprintf "%s\\n" "the script ran"\n'
const expectedBig = Buffer.from('folder-transfer sentinel')

/** A fixture for the built-app walk. File names and contents are fictional. */
export async function seedFolder(root, { large = false, marker } = {}) {
  await mkdir(root)
  await mkdir(join(root, 'an empty folder'))
  await mkdir(join(root, 'notes du café'))
  await writeFile(join(root, 'notes du café', 'résumé.txt'), CAPTION)
  await writeFile(join(root, 'run me.sh'), SCRIPT, { mode: 0o755 })
  if (marker !== undefined) await writeFile(join(root, 'copy marker'), marker)
  if (!large) return
  const entries = join(root, 'files')
  await mkdir(entries)
  for (let at = 0; at < PARTS; at++) {
    await writeFile(join(entries, `entry ${at}.txt`), `contents ${at}\n`)
  }
  const big = await open(join(root, 'large file.bin'), 'wx')
  try {
    await big.truncate(BIG_BYTES)
    for (const at of [0, 1024 ** 3 + 1, BIG_BYTES - expectedBig.length])
      await big.write(expectedBig, 0, expectedBig.length, at)
  } finally {
    await big.close()
  }
}

export async function addLinuxEntries(root) {
  assert.equal(process.platform, 'linux')
  await writeFile(join(root, 'Cover.jpg'), 'upper-case name')
  await writeFile(join(root, 'cover.jpg'), 'lower-case name')
  await writeFile(join(root, 'calendar:old'), 'a name Windows does not accept')
  await symlink('../outside only.txt', join(root, 'outside link'))
  await symlink('an empty folder', join(root, 'folder link'))
  await symlink('folder link', join(root, 'second folder link'))
  await run('mkfifo', [join(root, 'a pipe')])
}

/** Verify the ordinary tree before checking the destination-specific omissions. */
export async function checkLinuxEntries(root, { caseSensitive, internalLinks }) {
  const names = await readdir(root)
  const variants = names.filter((name) => /^cover\.jpg$/i.test(name))
  assert.equal(variants.length, caseSensitive ? 2 : 1)
  for (const name of variants) {
    const expected = name === 'Cover.jpg' ? 'upper-case name' : 'lower-case name'
    assert.equal(await readFile(join(root, name), 'utf8'), expected)
  }
  assert.equal(names.includes('a pipe'), false)
  assert.equal(names.includes('calendar:old'), process.platform !== 'win32')
  if (process.platform === 'win32') assert.equal(names.includes('outside link'), false)
  else assert.equal(await readlink(join(root, 'outside link')), '../outside only.txt')
  for (const [name, target] of [
    ['folder link', 'an empty folder'],
    ['second folder link', 'folder link'],
  ]) {
    if (!internalLinks) {
      assert.equal(names.includes(name), false)
      continue
    }
    assert.equal(await readlink(join(root, name)), target)
    assert.ok((await stat(join(root, name))).isDirectory())
  }
}
