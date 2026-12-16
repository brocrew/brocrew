import fs from 'node:fs'
import path from 'node:path'
import { PrivateDownloadFiles } from './privateDownloadFiles.js'
import { WINDOWS_DEVICE } from '../files.js'

const MAX_NAME_BYTES = 200
const code = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? ''

function userFileName(suggested: string, platform: NodeJS.Platform = process.platform): string {
  const base = suggested.split(/[\\/]/).pop() ?? ''
  let name = base
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- Strip filename control characters.
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_')
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/, '')
  if (name === '') name = 'download'
  if (platform === 'win32' && WINDOWS_DEVICE.test(name)) name = `_${name}`
  if (Buffer.byteLength(name) > MAX_NAME_BYTES) {
    const ext = path.extname(name)
    const keep = ext.length < 20 ? ext : ''
    let stem = name.slice(0, name.length - keep.length)
    while (Buffer.byteLength(stem) + Buffer.byteLength(keep) > MAX_NAME_BYTES)
      stem = stem.slice(0, -1)
    name = (stem + keep).replace(/[. ]+$/, '') || 'download'
  }
  return name
}
function* candidates(name: string): Generator<string> {
  yield name
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 1; i < 10000; i++) yield `${stem} (${i})${ext}`
}
const CROSS_DEVICE = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'])
const tempName = (dir: string): string =>
  path.join(dir, `.agent-chrome-${process.pid}-${Math.random().toString(36).slice(2, 10)}.part`)
async function copyInto(src: string, dest: string, files: PrivateDownloadFiles): Promise<void> {
  const tmp = tempName(path.dirname(dest))
  try {
    files.requireFile(src)
    files.prepare(path.dirname(dest))
    await fs.promises.copyFile(src, tmp, fs.constants.COPYFILE_EXCL)
    files.requireFile(tmp)
    const fh = await fs.promises.open(tmp, 'r+')
    try {
      await fh.sync()
    } finally {
      await fh.close()
    }
    try {
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      await fs.promises.link(tmp, dest)
    } catch (e) {
      if (code(e) === 'EEXIST') throw e
      if (fs.existsSync(dest)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      await fs.promises.rename(tmp, dest)
    }
  } finally {
    files.remove(tmp)
  }
}
function copyIntoSync(src: string, dest: string, files: PrivateDownloadFiles): void {
  const tmp = tempName(path.dirname(dest))
  try {
    files.requireFile(src)
    files.prepare(path.dirname(dest))
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_EXCL)
    files.requireFile(tmp)
    const fd = fs.openSync(tmp, 'r+')
    try {
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    try {
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      fs.linkSync(tmp, dest)
    } catch (e) {
      if (code(e) === 'EEXIST') throw e
      if (fs.existsSync(dest)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      fs.renameSync(tmp, dest)
    }
  } finally {
    files.remove(tmp)
  }
}
function preparePlacement(src: string, dir: string, files: PrivateDownloadFiles): void {
  files.requireFile(src)
  files.prepare(dir)
}
export async function placeFile(
  src: string,
  dir: string,
  suggested: string,
  placed?: (dest: string) => void,
  files = new PrivateDownloadFiles(path.dirname(src)),
): Promise<string | null> {
  if (!fs.existsSync(src)) return null
  preparePlacement(src, dir, files)
  for (const name of candidates(userFileName(suggested))) {
    const dest = path.join(dir, name)
    try {
      try {
        preparePlacement(src, dir, files)
        await fs.promises.link(src, dest)
      } catch (e) {
        if (!CROSS_DEVICE.has(code(e))) throw e
        await copyInto(src, dest, files)
      }
    } catch (e) {
      if (code(e) === 'EEXIST') continue
      throw e
    }
    placed?.(dest)
    files.remove(src)
    return dest
  }
  throw new Error('no free file name')
}
export function placeFileSync(
  src: string,
  dir: string,
  suggested: string,
  files = new PrivateDownloadFiles(path.dirname(src)),
): string | null {
  if (!fs.existsSync(src)) return null
  preparePlacement(src, dir, files)
  for (const name of candidates(userFileName(suggested))) {
    const dest = path.join(dir, name)
    try {
      try {
        preparePlacement(src, dir, files)
        fs.linkSync(src, dest)
      } catch (e) {
        if (!CROSS_DEVICE.has(code(e))) throw e
        copyIntoSync(src, dest, files)
      }
    } catch (e) {
      if (code(e) === 'EEXIST') continue
      throw e
    }
    files.remove(src)
    return dest
  }
  throw new Error('no free file name')
}
