import type { HandedPath } from '../../../shared/attachment-contracts'
import { recheckHandedPaths } from '../handed-path'
import type { HostedSession } from './hosted-session'

export async function prepareHandedFiles(
  session: Pick<HostedSession, 'cwd' | 'handedOnTheServer'>,
  attachments: readonly HandedPath[],
): ReturnType<typeof recheckHandedPaths> {
  const handed = await recheckHandedPaths(attachments, session.cwd)
  if ('refusal' in handed || session.handedOnTheServer === undefined) return handed
  await session.handedOnTheServer.copy(handed.paths)
  return {
    ...handed,
    paths: handed.paths.map((one) => {
      const copyNote = session.handedOnTheServer?.warningOf?.(one.path)
      return copyNote === undefined ? one : { ...one, copyNote }
    }),
  }
}
