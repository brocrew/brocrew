import {
  folderAPersonMustFixOf,
  spawnNoWaitClearsOf,
  startRefusalOf,
  startFailureOf,
  transientSetupFailureOf,
} from '@brobot2/runtime'
import { FolderNotThere } from '../../prepare-agent'
import { SessionUnavailable, saidOfAReopen, whatAFolderRefused } from '../session-unavailable'
import type { Provider } from '@brobot2/shared'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { theProviderLostIt } from './reopens'

function aShortageAsARefusal(error: unknown, id: string, reopening = false): unknown {
  const shortage = transientSetupFailureOf(error)
  if (shortage === null) return error
  return new SessionUnavailable(
    'machine-ran-short',
    `session ${id} was not ${reopening ? 'reopened' : 'started'}: this machine ran short ` +
      `(${shortage}): ${errorMessage(error)}`,
    { shortage, ...(reopening ? { reopening: true as const } : {}) },
    { cause: error },
  )
}

export function aRefusalAPersonReads(
  addressOf: (conversation: string) => string,
  provider: Provider | null,
  failed: unknown,
  id: string,
  reopening = false,
): unknown {
  if (reopening && theProviderLostIt(failed)) {
    return new SessionUnavailable(
      'its-session-is-gone',
      `${id}'s provider no longer has its session`,
      { address: addressOf(id), reopening: true },
      { cause: failed },
    )
  }
  const error = aFailedStartAsARefusal(provider, failed, id, reopening)
  const said = aFolderAsARefusal(aShortageAsARefusal(error, id, reopening), id, reopening)
  return reopening ? saidOfAReopen(said) : said
}

function aFailedStartAsARefusal(
  provider: Provider | null,
  error: unknown,
  id: string,
  reopening = false,
): unknown {
  const refused = startRefusalOf(error)
  if (refused === null && startFailureOf(error) === null) return error
  return new SessionUnavailable(
    refused === null ? 'its-provider-could-not-be-started' : 'its-provider-refused-it',
    `session ${id} was not ${reopening ? 'reopened' : 'started'}: ${errorMessage(error)}`,
    {
      ...(provider === null ? {} : { provider }),
      ...(refused === null || refused.said === null ? {} : { providerSaid: refused.said }),
      ...(refused?.requiredToolsTimedOut === true ? { requiredToolsTimedOut: true as const } : {}),
      ...(reopening ? { reopening: true as const } : {}),
    },
    { cause: error },
  )
}

function aFolderAsARefusal(error: unknown, id: string, reopening = false): unknown {
  const folder = folderAPersonMustFixOf(error)
  if (folder === null) return error
  return new SessionUnavailable(
    'its-folder-could-not-be-made',
    `session ${id} was not ${reopening ? 'reopened' : 'started'}: a folder it needs could not be ` +
      `made or written (${folder.code}): ${errorMessage(error)}`,
    { folder, ...(reopening ? { reopening: true as const } : {}) },
    { cause: error },
  )
}

export function aFolderThatIsGoneAsARefusal(
  error: unknown,
  cwd: string,
  id: string,
  folderIsGone: (cwd: string) => boolean,
): unknown {
  const isGone =
    error instanceof FolderNotThere ||
    (spawnNoWaitClearsOf(error) === 'ENOENT' && folderIsGone(cwd))
  if (!isGone) return error
  return new SessionUnavailable(
    'its-folder-is-gone',
    `session ${id} was not reopened: the folder it ran in is gone (${cwd}): ${errorMessage(error)}`,
    { folder: { code: 'ENOENT', path: cwd, syscall: null }, reopening: true },
    { cause: error },
  )
}

export function howAFailureReads(error: unknown, readsTranscripts = false): string {
  const shortage = transientSetupFailureOf(error)
  if (shortage === null) {
    const folder = folderAPersonMustFixOf(error, !readsTranscripts)
    if (folder === null) return errorMessage(error)
    const { failed, fix } = whatAFolderRefused(folder)
    return fix === null ? `BroCrew ${failed}` : `BroCrew ${failed}. ${fix}`
  }
  return shortage === 'EMFILE'
    ? 'BroCrew had too many files open'
    : 'this machine ran short of open files, processes or memory'
}
