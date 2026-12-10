import { providerDescriptor } from '@brobot2/shared'
import type { SessionStore } from '../../db/session-store'
import type { ThePieceATurnCarries } from '../message-records'
import { filesystemSpelling } from '../scratch-cwd'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { HeldGrant } from '../session-disclosures'
import type { HostedSession } from './hosted-session'

/** What the folder-grant reads need of RuntimeHost's deps. */
type FolderGrantDeps = {
  readonly store: Pick<SessionStore, 'openPiecesOf' | 'find'>
}

export function grantsOf(deps: FolderGrantDeps, conversation: string): readonly HeldGrant[] {
  try {
    return deps.store.openPiecesOf(conversation).flatMap((row) =>
      row.givenFolder?.use === 'grant' && row.giver !== null
        ? [
            {
              folder: row.givenFolder.folder,
              reaches: filesystemSpelling(row.givenFolder.folder),
              piece: row.piece,
              label: row.label,
              givenBy: row.giver,
              delivered: row.briefHandedOver === true,
            },
          ]
        : [],
    )
  } catch (error) {
    console.warn(
      `runtime host could not read the folders ${conversation} was granted: ${errorMessage(error)}`,
    )
    return []
  }
}

export function theWorkFoldersFor(
  deps: FolderGrantDeps,
  session: HostedSession,
  carrying: readonly ThePieceATurnCarries[],
  onAServer: boolean,
): string[] {
  session.grants = grantsOf(deps, session.id)
  if (onAServer) return []
  const carried = new Set(carrying.map(({ piece }) => piece))
  const folders = [
    ...session.grants
      .filter((grant) => grant.delivered || carried.has(grant.piece))
      .map((grant) => grant.reaches),
    ...carrying.flatMap(({ grant }) => (grant === undefined ? [] : [filesystemSpelling(grant)])),
  ]
  return [...new Set(folders)]
}

export function theWorkFoldersALaunchCarries(
  deps: FolderGrantDeps,
  conversation: string,
  onAServer: boolean,
): string[] {
  if (onAServer) return []
  const folders = grantsOf(deps, conversation)
    .filter((grant) => grant.delivered)
    .map((grant) => grant.reaches)
  return [...new Set(folders)]
}

export function whatAGrantReaches(
  deps: FolderGrantDeps,
  conversation: string,
): 'writes' | 'reads' | 'already' {
  const row = deps.store.find(conversation)
  if (row?.approvalMode === 'auto') return 'already'
  return row === null ? 'reads' : providerDescriptor(row.provider).approval.grantReach
}
