import {
  assertFilePath,
  assertFilePathPrefix,
  pathFor,
  realPathInsideRoots,
} from '../../shared/local-file-path.js'
import { openResolvedFile, type ResolvedFileFs } from '../../shared/file-reader.js'
import * as fs from 'node:fs'
export class LocalFileGuardError extends Error {}
export interface LocalFileGuardConfig {
  roots: string[]
  beforeOpen?: () => void
  platform?: NodeJS.Platform
  fs?: ResolvedFileFs
}
export type GuardedFile = ReturnType<typeof openResolvedFile>
function refuse(reason: string): never {
  throw new LocalFileGuardError(`This file cannot be used: ${reason}.`)
}
export function openGuardedFile(input: unknown, cfg: LocalFileGuardConfig): GuardedFile {
  assertFilePath(input, refuse)
  const platform = cfg.platform ?? process.platform
  const win = platform === 'win32'
  const P = pathFor(platform)
  const io: ResolvedFileFs = cfg.fs ?? fs
  const realpath = (p: string): string => (win ? io.realpathSync.native(p) : io.realpathSync(p))
  const lead = assertFilePathPrefix(input, win, refuse)
  if (!P.isAbsolute(lead)) refuse('the path is not absolute')
  const real = realPathInsideRoots(
    P.resolve(lead),
    cfg.roots.map((root) => P.resolve(root)),
    cfg.roots.join(', '),
    { realpath, P, win },
    refuse,
  )
  return openResolvedFile(real, cfg, io, win, LocalFileGuardError)
}
