import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** The one folder of a workspace for agents' throwaway files. BroCrew clears what is unused. */
export const tempFolder = (data: string): string => join(data, 'tmp')

export function makeTempFolder(data: string): string {
  const folder = tempFolder(data)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  return folder
}
