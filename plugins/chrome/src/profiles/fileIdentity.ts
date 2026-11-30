import fs from 'node:fs'
import { ProfileStoreError } from './store.js'

export interface FileIdentity {
  dev: string
  ino: string
  volume?: string
  uid?: string
  mode?: string
  birthtime?: string
  type?: 'directory'
}
export function readJson<T>(file: string, absent: () => T): T {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024)
      throw new ProfileStoreError('Shared Chrome metadata is not a regular file.')
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return absent()
    throw e
  }
}
export const directoryStat = (p: string) => {
  try {
    const s = fs.lstatSync(p, { bigint: true })
    if (!s.isDirectory() || s.isSymbolicLink())
      throw new ProfileStoreError('Profile folder identity changed.')
    return s
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
export const same = (a: FileIdentity | undefined, b: FileIdentity | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.volume === b.volume &&
  a.birthtime === b.birthtime &&
  a.type === b.type
