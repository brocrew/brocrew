const KEY_CHECK = {
  issuer: 'Anthropic',
  checkUrl: 'https://api.anthropic.com/v1/models?limit=100',
  spendsToken: true,
  header: 'x-api-key',
  prefix: '',
  extraHeaders: {
    'anthropic-version': '2023-06-01',
  },
  windowsLoginNeedsFile: true,
}
import { AuthUnavailableError, type AuthState } from '@brobot2/runtime'
import {
  claudeCredentialsFileReader,
  claudeKeychainTokenProviderAsync,
  claudeLoginStateWithAKey,
  parseClaudeOAuthToken,
  type ClaudeStart,
} from '@brobot2/runtime/claude'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import type { ApiKeyCheck } from '../../../shared/runtime-ipc'
import { bodyOf, checkKeyModelList, KEY_CHECK_TIMEOUT_MS, refusedAt, succeeded } from '../key-check'
import type { ConnectionKind } from '../kind'
import {
  loginOnce,
  machineLoginPresence,
  whyNoLoginFor,
  type ClaudeLoginSeams,
} from './subscription'

/**
 * Whether removing a provider's key leaves a login it runs on here, for the words a refused key is
 * said with. Codex has its own sign-in on either platform. Claude runs on the person's own Claude
 * Code login: on a Mac it is not read for this; on Windows its file is, and an expired one counts,
 * since a start renews it. Linux, where the tests run, answers as a Mac does.
 */
function aLoginRunsWithoutAKey(
  platform: NodeJS.Platform = process.platform,
  readClaudeLogin: () => string | null = () => claudeCredentialsFileReader()(),
): boolean {
  if (!KEY_CHECK.windowsLoginNeedsFile || platform !== 'win32') return true
  try {
    return parseClaudeOAuthToken(readClaudeLogin(), 0) !== null
  } catch {
    return false
  }
}

/** Where a Claude check sends its one-token request, to learn whether the key's account can pay. */
const CLAUDE_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'

/**
 * The model a Claude check spends its one token on: the newest Haiku in the provider's own list,
 * the cheapest family, or else the newest model listed. Read from the list rather than named here,
 * so a retired model is never asked for. `null` when the list names none.
 */
export function theCheapestModel(ids: readonly string[]): string | null {
  return ids.find((id) => id.includes('haiku')) ?? ids[0] ?? null
}

/** The `id`s of an Anthropic model list, newest first as the provider sends them. */
function modelIdsIn(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  return data.flatMap((row) => {
    const id = (row as { id?: unknown } | null)?.id
    return typeof id === 'string' ? [id] : []
  })
}

/**
 * Whether an Anthropic refusal says the key's account can't pay. Its `billing_error` type, or a 402,
 * says so; a request refused for a balance with no credit comes back as a 400
 * `invalid_request_error` whose only sign is its message, so that is read too. Only classified,
 * never shown.
 */
function cannotPay(status: number, body: unknown): boolean {
  const error = (body as { error?: { type?: unknown; message?: unknown } } | null)?.error
  if (status === 402 || error?.type === 'billing_error') return true
  return (
    status === 400 &&
    typeof error?.message === 'string' &&
    error.message.toLowerCase().includes('credit balance')
  )
}

/** The native one-token billing check, after the same no-cost list request. */
async function checkClaudeKey(key: string, fetchFor: typeof fetch = fetch): Promise<ApiKeyCheck> {
  const checked = await checkKeyModelList(KEY_CHECK, key, fetchFor)
  if ('answer' in checked) return checked.answer
  const { listed, issuer, headers, unreachable } = checked
  if (!KEY_CHECK.spendsToken) return { ok: true }
  const model = theCheapestModel(modelIdsIn(await bodyOf(listed)))
  if (model === null) return { ok: true }
  let asked: Response
  try {
    asked = await fetchFor(CLAUDE_MESSAGES_URL, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] }),
      signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
    })
  } catch {
    return unreachable
  }
  if (succeeded(asked.status)) return { ok: true, answeredARequest: true }
  if (cannotPay(asked.status, await bodyOf(asked))) {
    return {
      ok: false,
      cannotPay: true,
      reason: 'This key’s account can’t pay. Add credit or replace the key.',
    }
  }
  if (asked.status === 429) {
    return {
      ok: false,
      reason: 'Too many requests right now. Try again.',
    }
  }
  if (asked.status === 403) {
    return {
      ok: false,
      reason: 'Key refused for this check. Check key permissions.',
    }
  }
  return refusedAt(issuer, asked.status)
}

export const keyPolicy = {
  check: checkClaudeKey,
  loginRunsWithoutAKey: aLoginRunsWithoutAKey,
}

export const NOT_A_SIGN_IN: AuthState = {
  state: 'unknown',
  reason: 'Use Check key to check this API-key connection.',
}

export interface ClaudeKeySeams extends ClaudeLoginSeams {
  readonly platform?: NodeJS.Platform
  readonly loginPresence?: (signal?: AbortSignal) => Promise<boolean | undefined>
}

/** What a check reports while a key is saved: the key is not opened and the Mac login not read. */
export async function stateOnTheKey(seams: ClaudeKeySeams, signal?: AbortSignal) {
  const platform = seams.platform ?? process.platform
  const state = claudeLoginStateWithAKey(undefined, undefined, platform)
  if (platform !== 'darwin') return state
  const behind = await (seams.loginPresence ?? machineLoginPresence)(signal)
  return behind === undefined ? state : { ...state, loginBehindTheKey: behind }
}

/** A saved key that cannot be opened is said as the launch's missing sign-in. */
export async function readClaudeKey(
  read: (() => string | null | Promise<string | null>) | undefined,
): Promise<string | null> {
  try {
    return (await read?.()) ?? null
  } catch (error) {
    if (error instanceof ApiKeyUnreadableError)
      throw new AuthUnavailableError('claude', error.message)
    throw error
  }
}

export function claudeApiKey(seams: ClaudeKeySeams): ConnectionKind<ClaudeStart> {
  return {
    id: 'claude-api-key',
    provider: 'claude',
    label: 'API key',
    fields: [{ name: 'key', label: 'API key', secret: true }],
    async prepare(connection) {
      const key = await readClaudeKey(() => connection.secret())
      if (!key) throw new AuthUnavailableError('claude', 'The selected API key is unavailable')
      return {
        apiKeyProvider: () => key,
        launchTokenProvider: loginOnce(seams),
        authTokenProviderAsync: claudeKeychainTokenProviderAsync(),
        whyNoLogin: whyNoLoginFor(seams),
      }
    },
    async check() {
      return NOT_A_SIGN_IN
    },
  }
}
