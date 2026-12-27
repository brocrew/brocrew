import { realResolve, sameFolder } from '../internal/real-path'
import { ownFolderBeside, type ProviderRuntimeContext } from '../runtime'

/**
 * The folders beside `cwd` an agent works in: its own, and the one for everybody's throwaway files.
 * Claude Code knows `cwd` by its real path only. A link it was given by is named too, as long as it
 * leads there, or a file reached that way would count as outside.
 */
export function openFolders(
  cwd: string,
  {
    agentFolder,
    tempFolder,
    cwd: given = cwd,
  }: Pick<ProviderRuntimeContext, 'agentFolder' | 'tempFolder'> & { cwd?: string },
): readonly string[] {
  const folders = [
    ...(realResolve(cwd) !== given && sameFolder(cwd, given) ? [given] : []),
    ...(tempFolder === undefined ? [] : [tempFolder]),
    ...ownFolderBeside(cwd, agentFolder),
  ]
  return [...new Set(folders)]
}
