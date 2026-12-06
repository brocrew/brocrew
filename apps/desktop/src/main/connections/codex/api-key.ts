const KEY_CHECK = {
  issuer: 'OpenAI',
  checkUrl: 'https://api.openai.com/v1/models',
  spendsToken: false,
  header: 'authorization',
  prefix: 'Bearer ',
  extraHeaders: {},
  windowsLoginNeedsFile: false,
}
import type { ApiKeyCheck } from '../../../shared/runtime-ipc'
import { checkKeyModelList } from '../key-check'
import { AuthUnavailableError, type AuthState } from '@brobot2/runtime'
import { codexAuthHealth, codexFolderSignIn, type CodexStart } from '@brobot2/runtime/codex'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import type { ConnectionKind } from '../kind'

/** What a good listing of the models leaves open, said beside its yes. */
export const LISTING_CANNOT_TELL_CREDIT = 'Key accepted. Credit isn’t checked.'

/** Codex's model list checks its key without spending a token. */
async function checkCodexKey(key: string, fetchFor: typeof fetch = fetch): Promise<ApiKeyCheck> {
  const checked = await checkKeyModelList(KEY_CHECK, key, fetchFor)
  return 'answer' in checked ? checked.answer : { ok: true, note: LISTING_CANNOT_TELL_CREDIT }
}

export const keyPolicy = {
  check: checkCodexKey,
  loginRunsWithoutAKey: () => true,
}

/** What a Codex program asks of its connection: the folder's sign-in, and its word on a key. */
export const codexSignInAsRead: NonNullable<CodexStart['signIn']> = {
  ...codexFolderSignIn,
  answersOnAKey: (state) => state.state === 'usable' && state.login === 'api-key',
}

/** A saved key that cannot be opened is said as the launch's missing sign-in. */
export async function readCodexKey<Key>(read: () => Key | null | Promise<Key | null>) {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ApiKeyUnreadableError)
      throw new AuthUnavailableError('codex', error.message)
    throw error
  }
}

export const NOT_A_CODEX_SIGN_IN: AuthState = {
  state: 'unknown',
  reason: 'Use Check key to check this API-key connection.',
}

/** A Codex API key: held in the program's memory only, so nothing is written in the folder. */
export function codexApiKey(): ConnectionKind<CodexStart> {
  return {
    id: 'codex-api-key',
    provider: 'codex',
    label: 'API key',
    fields: [{ name: 'key', label: 'API key', secret: true }],
    async prepare(connection) {
      const key = await readCodexKey(() => connection.secret())
      if (key === null)
        throw new AuthUnavailableError('codex', 'The selected API key is unavailable')
      return { apiKey: key, authHealth: codexAuthHealth, signIn: codexSignInAsRead }
    },
    async check() {
      return NOT_A_CODEX_SIGN_IN
    },
  }
}
