import { rmSync } from 'node:fs'
import { afterEach, beforeEach } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { agentCallerId } from '../../src/main/runtime/agent-tools'
import type { AppDatabase } from '../../src/main/db/connection'
import { createSessionStore } from '../../src/main/db/session-store'
import { RuntimeHost } from './test-host'
import {
  RecordingSink,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
} from '../lib/host-fixture'
import { theFirstFreeName } from '../lib/the-first-free-name'

/** A real host over a real SQLite store, with a person's window, for the doors that write rules. */
export interface RulesWorld {
  readonly host: RuntimeHost
  readonly db: AppDatabase
  readonly window: RecordingSink
  /** Opens a conversation as `profileId` in the person's window. */
  opens(profileId: string): Promise<string>
  /** `asking` proposes rules for another profile; answers the waiting request's id. */
  proposes(
    asking: string,
    said: { about: string; text: string; why: string; expectedVersion: number },
  ): string
  /** Only the row that ends a proposal fails to save: a real SQLite failure the store does not retry. */
  theEndingRowCannotBeSaved(): void
}

/** Registers the world's set-up and tear-down for each test of the calling file. */
export function aRulesWorld(prefix: string): RulesWorld {
  let userData = ''
  let work = ''
  let db: AppDatabase
  let host: RuntimeHost
  let window: RecordingSink

  beforeEach(() => {
    userData = fixtureFolder(`${prefix}-`)
    work = fixtureFolder(`${prefix}-work-`)
    db = fixtureDatabase(userData)
    let clock = Date.UTC(2031, 0, 1)
    const tick = (): number => clock++
    const sessions = new FakeProviderSessions()
    host = new RuntimeHost({
      store: createSessionStore(db, tick, undefined, theFirstFreeName),
      ...numberedFixtureHostPaths(() => userData, tick),
      createRuntime: (provider: Provider) => new FakeRuntime(provider, { sessions }),
    })
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    for (const dir of [userData, work]) rmSync(dir, { recursive: true, force: true })
  })

  return {
    get host() {
      return host
    },
    get db() {
      return db
    },
    get window() {
      return window
    },
    opens: async (profileId) =>
      (
        await host.createSession(
          { provider: 'claude', profileId, cwd: work, approvalMode: 'auto' },
          window,
        )
      ).sessionId,
    proposes: (asking, said) => {
      const asked = host.proposeAgentRules(
        asking,
        { ...said, relaying: false },
        { ownerId: agentCallerId(asking) },
      )
      if (!asked.ok || asked.wrote !== 'a-request') throw new Error('the ask was not written')
      return asked.askId
    },
    theEndingRowCannotBeSaved: () => {
      db.exec(`CREATE TRIGGER fictional_full BEFORE INSERT ON events
        WHEN NEW.type = 'instruction_settled'
        BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
    },
  }
}
