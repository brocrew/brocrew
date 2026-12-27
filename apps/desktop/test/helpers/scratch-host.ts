import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost, TestHostDeps as RuntimeHostDeps } from './test-host'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import {
  fixtureDatabase,
  fixtureFolder,
  RecordingSink,
  syntheticProviderHome,
} from '../lib/host-fixture'
import { theFirstFreeName } from '../lib/the-first-free-name'

export function scratchHostState(prefix: string, now: () => number) {
  const userData = fixtureFolder(prefix + '-')
  const root = fixtureFolder(prefix + '-root-')
  const db = fixtureDatabase(userData)
  return {
    userData,
    root,
    db,
    store: createSessionStore(db, now, undefined, theFirstFreeName),
    issued: new FakeProviderSessions(),
    window: new RecordingSink('webContents:1'),
  }
}

/** Provider homes and conversation folders laid out under one scratch data folder. */
export function homesUnder(
  userData: () => string,
): Required<Pick<RuntimeHostDeps, 'prepareProviderHome' | 'providerHomePath' | 'resolveCwd'>> {
  return {
    prepareProviderHome: syntheticProviderHome(userData),
    providerHomePath: (provider: Provider) => join(userData(), 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(userData(), sessionId, requested),
  }
}

/** Closes every conversation the hosts hold and the database, then removes the scratch folders. */
export async function closeAndRemove(
  hosts: readonly Pick<RuntimeHost, 'closeAll'>[],
  db: AppDatabase,
  ...folders: string[]
): Promise<void> {
  for (const host of hosts) await host.closeAll()
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
}

/** A scratch database with its session store and no host; `close` removes both. */
export function scratchStore(prefix: string, now?: () => number) {
  const folder = fixtureFolder(prefix)
  const db = fixtureDatabase(folder)
  return {
    folder,
    db,
    store: createSessionStore(db, now, undefined, theFirstFreeName),
    close: (): void => {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** A conversation written straight into a store: a Claude one that asks, unless `over` says. */
export function storedConversation(
  store: SessionStore,
  id: string,
  over: Partial<Parameters<SessionStore['create']>[0]> = {},
): void {
  store.create({
    id,
    provider: 'claude',
    cwd: '/work',
    approvalMode: 'ask',
    profileId: 'default',
    ...over,
  })
}

/** A stored conversation that started, was launched and is idle, then wrote `rows`. */
export function idleConversation(
  store: SessionStore,
  id: string,
  rows: Parameters<SessionStore['append']>[2][],
  at: number,
): void {
  storedConversation(store, id)
  const all = [
    {
      type: 'session',
      state: 'started',
      ref: { provider: 'claude', sessionId: `p_${id}`, cwd: '/work', rotation: 0 },
    },
    { type: 'launched' },
    { type: 'status', state: 'idle' },
    ...rows,
  ] as Parameters<SessionStore['append']>[2][]
  all.forEach((event, ordinal) => store.append(id, ordinal, event, at + ordinal))
}
