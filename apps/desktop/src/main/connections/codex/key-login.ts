/**
 * A Codex folder an older build logged an API key into: its stamp, and the way back to the shared
 * sign-in. Nothing here logs a key in: a key lives in its program's memory only.
 */
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AuthUnavailableError } from '@brobot2/runtime'
import {
  codexAccountIn,
  makeRoomForACodexSignIn,
  type CodexKeyOutcome,
} from '@brobot2/runtime/codex'

/** Read the saved key for process-local launch auth, and log an old key login out of a folder. */
export interface CodexKeySeam {
  /** The key and its timestamp, if recorded. Throws when a saved key cannot be read. */
  current(connectionId?: string): CodexSavedKey | null | Promise<CodexSavedKey | null>
  /** Presence alone never needs to decrypt a key. */
  isSaved?(): boolean
  change(providerHome: string): Promise<CodexKeyOutcome>
}
/** A saved key and when it was saved, when that is recorded. */
export interface CodexSavedKey {
  readonly key: string
  readonly setAt: number | null
}

const CODEX_KEY_STAMP = 'brobot-api-key-login.json'

export async function codexKeyStampOf(home: string): Promise<{ setAt: number | null } | null> {
  try {
    const read = JSON.parse(await readFile(join(home, CODEX_KEY_STAMP), 'utf8')) as {
      setAt?: unknown
    }
    return typeof read.setAt === 'number' || read.setAt === null ? { setAt: read.setAt } : null
  } catch {
    return null
  }
}

export async function retireCodexKeyStamp(home: string): Promise<void> {
  try {
    await rm(join(home, CODEX_KEY_STAMP), { force: true })
  } catch (error) {
    console.warn(
      `could not remove an obsolete Codex API-key stamp: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

export async function leaveTheCodexKeyLogin(
  home: string,
  logout: () => ReturnType<CodexKeySeam['change']>,
): Promise<void> {
  const account = await codexAccountIn(home)
  if (account !== null && account !== 'api-key') {
    await retireCodexKeyStamp(home)
    return
  }
  const putBack = await makeRoomForACodexSignIn(home)
  const done = await logout()
  await putBack()
  if (!done.ok) throw new AuthUnavailableError('codex', `${done.reason} Try again in a moment.`)
  await retireCodexKeyStamp(home)
}
