import { join } from 'node:path'
import type { CodexTransport } from './codex-transport'
import type { HooksListResponse } from './protocol/v2/HooksListResponse'

/**
 * Codex lists a hook it finds in the profile's own `CODEX_HOME` as untrusted, and an untrusted
 * hook never runs. This records trust, through Codex's own config write, for the hooks Codex
 * reports as `user`, so they run, as the profile's hooks do for Claude. Those are the ones that
 * home's `hooks.json` or `config.toml` names, also when the file is a link to one elsewhere.
 * A project's hooks and managed hooks carry other labels and are left alone. The hash comes from
 * Codex's own listing.
 *
 * It never stops a launch: after a failure it warns, and the hooks stay untrusted.
 */
export async function trustHooksInProfileHome(
  transport: Pick<CodexTransport, 'request'>,
  providerHome: string,
  cwd: string,
): Promise<void> {
  try {
    const listed = (await transport.request('hooks/list', { cwds: [cwd] })) as HooksListResponse
    const state: Record<string, { trusted_hash: string }> = {}
    for (const hook of listed.data.flatMap((entry) => entry.hooks)) {
      if (
        hook.source === 'user' &&
        (hook.trustStatus === 'untrusted' || hook.trustStatus === 'modified')
      ) {
        state[hook.key] = { trusted_hash: hook.currentHash }
      }
    }
    if (Object.keys(state).length === 0) return
    await transport.request('config/value/write', {
      keyPath: 'hooks.state',
      value: state,
      mergeStrategy: 'upsert',
      filePath: join(providerHome, 'config.toml'),
    })
  } catch (error) {
    console.warn('[codex-hooks] the profile hooks were not trusted', error)
  }
}
