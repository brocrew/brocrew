import { win32 } from 'node:path'
import type { ProviderProgramFrom } from '../../shared/runtime-ipc'

/**
 * Where Windows keeps a program that was put on `PATH` or installed with npm. npm's `.cmd` cannot
 * start without a shell, so each folder is also asked for the `.exe` that shim runs. npm's usual
 * folder comes first; a prefix someone set, and nvm for Windows, are folders on `PATH`.
 */
export function windowsCandidates(
  appData: string | undefined,
  onPath: readonly string[],
  program: { readonly exe: string; readonly npmPackage: readonly string[] },
): { path: string; from: ProviderProgramFrom }[] {
  const npm = (folder: string) => ({
    path: win32.join(folder, 'node_modules', ...program.npmPackage, 'bin', program.exe),
    from: 'npm' as const,
  })
  return [
    ...(appData === undefined ? [] : [npm(win32.join(appData, 'npm'))]),
    ...onPath.flatMap((folder) => [
      { path: win32.join(folder, program.exe), from: 'path' as const },
      npm(folder),
    ]),
  ]
}
