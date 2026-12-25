import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterTheHome } from '../shared/home-spelling'

/** A folder as a person or an agent typed it, with `~` read as the home folder. One rule everywhere. */
export function expandHome(path: string): string {
  const rest = afterTheHome(path, process.platform)
  if (rest === null) return path
  return rest === '' ? homedir() : join(homedir(), rest)
}
