import { providerDescriptor } from '@brobot2/shared'
import type { ProtectedPlaceNotice } from '../../../shared/work-folders'
import type { SessionStore } from '../../db/session-store'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { ThePieceATurnCarries } from '../message-records'
import { filesystemSpelling } from '../scratch-cwd'
import { errorMessage, type HeldGrant } from '../session-disclosures'
import type { HostedSession } from './hosted-session'

/** What the folder-grant reads need of RuntimeHost's deps. */
type FolderGrantDeps = {
  readonly store: Pick<SessionStore, 'openPiecesOf' | 'find'>
} & Pick<RuntimeHostDeps, 'protectedPlaceOf'>

/**
 * 🔴 **W4.189 · the grants a conversation's open pieces hold** — each piece whose give granted a
 * folder ({@link GivenFolder}, `use: 'grant'`), read from its ledger, so a piece that ends (a reply,
 * a take-back, a close, its held brief cancelled) takes its grant with it. ⛔ An older give's
 * folder was recorded raw (`WorkRow.folder`) and is never read here. ⚠️ A read that fails grants
 * nothing, and says so.
 */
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
              // ⛔ Never the fold's `state`: an abandoned brief stalls the piece open, and its
              // grant would then ride turns that never carried the brief (W4.189 review).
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

/**
 * 🔴 **W4.189 · the folders a turn carries** — every open piece's grant whose brief has been
 * handed over, and those of the pieces THIS turn hands over (`carrying`, each with its own grant:
 * ⚠️ a brief that goes straight out is written down AFTER its handover, so its piece is not read
 * yet). ⛔ A grant never reaches the provider before the brief that explains it. ⚑ Read afresh,
 * and handed to the handle as the whole list just before its `send` — next-turn on both
 * providers, so the turn this starts is the first to have it, and the first without a grant whose
 * piece has ended.
 */
export function theWorkFoldersFor(
  deps: FolderGrantDeps,
  session: HostedSession,
  carrying: readonly ThePieceATurnCarries[],
): string[] {
  session.grants = grantsOf(deps, session.id)
  const carried = new Set(carrying.map(({ piece }) => piece))
  const folders = [
    ...session.grants
      .filter((grant) => grant.delivered || carried.has(grant.piece))
      .map((grant) => grant.reaches),
    ...carrying.flatMap(({ grant }) => (grant === undefined ? [] : [filesystemSpelling(grant)])),
  ]
  return [...new Set(folders)]
}

/**
 * ⚑ **W4.189 · the folders a launch carries** — the grants of its open pieces whose briefs it has
 * had; a held brief adds its own at the handover that delivers it ({@link theWorkFoldersFor}).
 */
export function theWorkFoldersALaunchCarries(
  deps: FolderGrantDeps,
  conversation: string,
): string[] {
  const folders = grantsOf(deps, conversation)
    .filter((grant) => grant.delivered)
    .map((grant) => grant.reaches)
  return [...new Set(folders)]
}

/**
 * ⚑ **W4.189 · what a grant changes for the conversation holding it**, by its provider and its
 * approval mode — see `GiveOutcome.grantReach`.
 */
export function whatAGrantReaches(
  deps: FolderGrantDeps,
  conversation: string,
): 'writes' | 'reads' | 'already' {
  const row = deps.store.find(conversation)
  if (row?.approvalMode === 'auto') return 'already'
  return row === null ? 'reads' : providerDescriptor(row.provider).approval.grantReach
}

/**
 * 🔴 **W4.189 · D — the place a folder meets, said and never refused** (R92). ⚑ Asked of the
 * places as this run knows them ({@link RuntimeHostDeps.thePlaces}); ⚠️ a host given none names
 * none, and a reading that throws is said as `could-not-check`.
 */
export function aProtectedPlaceFor(
  deps: FolderGrantDeps,
  folder: string,
): ProtectedPlaceNotice | null {
  const placeOf = deps.protectedPlaceOf
  if (placeOf === undefined) return null
  try {
    return placeOf(folder)
  } catch (error) {
    console.warn(
      `runtime host could not compare ${folder} with the places it names: ${errorMessage(error)}`,
    )
    return { kind: 'could-not-check' }
  }
}
