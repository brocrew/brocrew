import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { codexRolloutPath } from '../../database/codex-records'
import type { SessionRef } from '@brobot2/runtime'

/** Select the highest schema version; older databases can name threads Codex has moved past. */
export function newestStateDatabase(home: string): string | null {
  if (!existsSync(home)) return null
  const versions = readdirSync(home)
    .map((name) => ({ name, version: /^state_(\d+)\.sqlite$/.exec(name)?.[1] }))
    .filter((entry): entry is { name: string; version: string } => entry.version !== undefined)
    .sort((a, b) => Number(b.version) - Number(a.version))
  return versions[0] ? join(home, versions[0].name) : null
}

export async function nativePath(home: string, ref: SessionRef): Promise<string | null> {
  const state = newestStateDatabase(home)
  if (state === null) return null
  const found = await codexRolloutPath(state, ref.sessionId)
  return found !== null && existsSync(found) ? found : null
}
export function ownsRecord(home: string, file: string): boolean {
  const real = (one: string): string => {
    try {
      return realpathSync.native(one)
    } catch {
      return resolve(one)
    }
  }
  const resolved = real(file)
  const under = (folder: string): boolean => resolved.startsWith(join(real(home), folder) + sep)
  return (
    (under('sessions') || under('archived_sessions')) &&
    /^rollout-.*\.jsonl$/.test(basename(resolved))
  )
}
