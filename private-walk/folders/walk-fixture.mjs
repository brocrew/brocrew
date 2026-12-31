import assert from 'node:assert/strict'
import { mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'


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

export async function checkFolder(root, { executable = false, marker } = {}) {
  assert.deepEqual(await readdir(join(root, 'an empty folder')), [])
  assert.equal(await readFile(join(root, 'notes du café', 'résumé.txt'), 'utf8'), CAPTION)
  assert.equal(await readFile(join(root, 'run me.sh'), 'utf8'), SCRIPT)
  if (executable)
    assert.ok((await stat(join(root, 'run me.sh'))).mode & 0o100, 'script lost its executable bit')
  if (marker !== undefined) assert.equal(await readFile(join(root, 'copy marker'), 'utf8'), marker)
}
