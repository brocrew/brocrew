import {
  claudeLoginKeeping,
  claudeLoginRenewer,
  defaultKeychainReaderAsync,
  probeClaudeCodeLogin,
} from '@brobot2/runtime/claude'
import type { ClaudeConnectionSeams } from './by-connection'

export interface ClaudeConnectionDesktopSeams {
  readonly renewal?: typeof claudeLoginRenewer
  readonly probe?: typeof probeClaudeCodeLogin
  readonly readLogin?: typeof defaultKeychainReaderAsync
}

/** What the Claude connections take from the app; `installed` finds the person's Claude Code. */
export function claudeConnectionInputs(
  context: {
    readonly platform: NodeJS.Platform
    readonly signal: AbortSignal
    readonly keys: {
      read(provider: 'claude', connectionId?: string): Promise<string | null>
      status(provider: 'claude'): { readonly set: boolean; readonly unreadableReason?: string }
    }
  },
  installed: () => string | null,
  seams: ClaudeConnectionDesktopSeams = {},
): ClaudeConnectionSeams {
  const key = (connectionId?: string): Promise<string | null> =>
    context.keys.read('claude', connectionId)
  const readLogin = seams.readLogin ?? defaultKeychainReaderAsync
  const renew = (seams.renewal ?? claudeLoginRenewer)({
    readLogin,
    signal: context.signal,
    findProgram: installed,
  })
  return {
    runtime: { programFound: installed, key },
    home: { key, programFound: installed },
    auth: {
      platform: context.platform,
      key,
      programFound: installed,
      renewLogin: renew,
      keep: claudeLoginKeeping({
        readLogin,
        renew,
        signal: context.signal,
        findProgram: installed,
      }),
      probeLogin: (signal) =>
        (seams.probe ?? probeClaudeCodeLogin)({
          findProgram: installed,
          platform: context.platform,
          signal: signal === undefined ? context.signal : AbortSignal.any([context.signal, signal]),
        }),
    },
  }
}
