import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { join } from 'node:path'

export const WORKSPACE_DIRNAME = 'brobot-workspace'

export const WORKSPACE_CANARY = 'BROBOT-WORKSPACE-CANARY-4F2A'

export function brobotWorkspace(userData: string): string {
  return join(userData, WORKSPACE_DIRNAME)
}

export function workspaceInstructionFiles(): { name: string; content: string }[] {
  return []
}

export function workspaceOwnFilesIn(
  _userData: string,
): { readonly path: string; readonly content: string }[] {
  void _userData
  return []
}

function errno(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

export function publishOwnFile(
  dir: string,
  name: string,
  content: string,

  where = 'the BroCrew workspace',
): void {
  const path = join(dir, name)
  try {
    writeAtomicallySync(path, content)
  } catch (cause) {
    throw new Error(
      `could not put ${name} in ${where}: ${path} (${errno(cause) ?? String(cause)})`,
      { cause },
    )
  }
}
