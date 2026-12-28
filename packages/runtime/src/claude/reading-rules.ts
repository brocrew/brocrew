import { resolve } from 'node:path'
import { realResolve } from '../internal/real-path'

/**
 * Claude Code's own rules for reading these folders without asking. As an additional directory a
 * folder would also open to changes, once a person allows changes for the conversation. A rule holds
 * only where the path asked for and the real one both match, so a folder behind a link gets two,
 * also one that is not there yet.
 */
export function readingRules(folders: readonly string[]): string[] {
  const spelled = folders.flatMap((folder) => [
    resolve(folder),
    realResolve(folder) ?? resolve(folder),
  ])
  return [...new Set(spelled)].map(readingRule)
}

export const readingRule = (folder: string): string => `Read(/${inARule(folder)}/**)`

/** Rules write a Windows path as `/c/Users/me`. */
export function inARule(path: string): string {
  const windows = /^([a-z]):[\\/]/i.exec(path)
  return windows === null
    ? path
    : `/${windows[1]!.toLowerCase()}${path.slice(2).replaceAll('\\', '/')}`
}
