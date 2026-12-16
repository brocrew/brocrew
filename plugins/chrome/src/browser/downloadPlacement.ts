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

interface PlacementIO<Effect> {
  copy(src: string, dest: string): Effect
  flush(file: string): Effect
  link(src: string, dest: string): Effect
  rename(src: string, dest: string): Effect
}

const asynchronousIO: PlacementIO<Promise<void>> = {
  copy: (src, dest) => fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL),
  flush: async (file) => {
    const fh = await fs.promises.open(file, 'r+')
    try {
      await fh.sync()
    } finally {
      await fh.close()
    }
  },
  link: (src, dest) => fs.promises.link(src, dest),
  rename: (src, dest) => fs.promises.rename(src, dest),
}
const synchronousIO: PlacementIO<void> = {
  copy: (src, dest) => fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL),
  flush: (file) => {
    const fd = fs.openSync(file, 'r+')
    try {
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  },
  link: (src, dest) => fs.linkSync(src, dest),
  rename: (src, dest) => fs.renameSync(src, dest),
}

function* copyInto<Effect>(
  src: string,
  dest: string,
  files: PrivateDownloadFiles,
  io: PlacementIO<Effect>,
): Generator<Effect, void, void> {
  const tmp = tempName(path.dirname(dest))
  try {
    files.requireFile(src)
    files.prepare(path.dirname(dest))
    yield io.copy(src, tmp)
    files.requireFile(tmp)
    yield io.flush(tmp)
    try {
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      yield io.link(tmp, dest)
    } catch (e) {
      if (code(e) === 'EEXIST') throw e
      if (fs.existsSync(dest)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      files.requireFile(tmp)
      files.prepare(path.dirname(dest))
      yield io.rename(tmp, dest)
    }
  } finally {
    files.remove(tmp)
  }
}

/** The same placement decisions yield either pending I/O or completed synchronous I/O. */
function* placement<Effect>(
  src: string,
  dir: string,
  suggested: string,
  files: PrivateDownloadFiles,
  io: PlacementIO<Effect>,
  placed?: (dest: string) => void,
): Generator<Effect, string | null, void> {
  if (!fs.existsSync(src)) return null
  files.requireFile(src)
  files.prepare(dir)
  for (const name of candidates(userFileName(suggested))) {
    const dest = path.join(dir, name)
    try {
      try {
        files.requireFile(src)
        files.prepare(dir)
        yield io.link(src, dest)
      } catch (e) {
        if (!CROSS_DEVICE.has(code(e))) throw e
        yield* copyInto(src, dest, files, io)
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

export async function placeFile(
  src: string,
  dir: string,
  suggested: string,
  placed?: (dest: string) => void,
  files = new PrivateDownloadFiles(path.dirname(src)),
): Promise<string | null> {
  const steps = placement(src, dir, suggested, files, asynchronousIO, placed)
  let step = steps.next()
  while (!step.done) {
    try {
      await step.value
    } catch (error) {
      step = steps.throw(error)
      continue
    }
    step = steps.next()
  }
  return step.value
}

export function placeFileSync(
  src: string,
  dir: string,
  suggested: string,
  files = new PrivateDownloadFiles(path.dirname(src)),
): string | null {
  const steps = placement(src, dir, suggested, files, synchronousIO)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}
