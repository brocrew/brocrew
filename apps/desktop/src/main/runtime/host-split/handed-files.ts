import type { HandedPath } from '../../../shared/attachment-contracts'
import { recheckHandedPaths } from '../handed-path'
import type { HostedSession } from './hosted-session'

export async function prepareHandedFiles(
  session: Pick<HostedSession, 'cwd' | 'handedOnTheServer'>,
  attachments: readonly HandedPath[],
  copyFailed?: (error: unknown) => { refusal: string },
): ReturnType<typeof recheckHandedPaths> {
  const handed = await recheckHandedPaths(attachments, session.cwd)
  if ('refusal' in handed || session.handedOnTheServer === undefined) return handed
  try {
    await session.handedOnTheServer.copy(handed.paths)
  } catch (error) {
    if (copyFailed === undefined) throw error
    return copyFailed(error)
  }
  return handed
}
