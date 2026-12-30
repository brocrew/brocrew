import type { HandedPath } from '../../../shared/attachment-contracts'
import { recheckHandedPaths } from '../handed-path'
import type { HostedSession } from './hosted-session'

export interface PreparedHandedFiles {
  readonly paths: HandedPath[]
  readonly providerPaths?: readonly HandedPath[]
}

export async function prepareHandedFiles(
  session: Pick<HostedSession, 'cwd' | 'handedOnTheServer'>,
  attachments: readonly HandedPath[],
): Promise<PreparedHandedFiles | { refusal: string }> {
  const handed = await recheckHandedPaths(attachments, session.cwd)
  if ('refusal' in handed || session.handedOnTheServer === undefined) return handed
  const copies = await session.handedOnTheServer.copy(handed.paths)
  const providerPaths: HandedPath[] = []
  const paths = handed.paths.map((one, index) => {
    const copy = copies[index]
    if (copy === undefined) throw new Error(`${one.path} was not copied to the server`)
    providerPaths.push({ ...one, path: copy.path, outsideCwd: true })
    return copy.warning === undefined ? one : { ...one, copyNote: copy.warning }
  })
  return { paths, providerPaths }
}
