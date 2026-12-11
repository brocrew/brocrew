import { closeHostFixtureFailFast, RecordingSink } from './lib/host-fixture'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { normalizeMessage } from '../../../packages/runtime/src/claude/normalize'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { usageLimitConversations, usageLimitHost } from './lib/usage-limit-world'

/**
 * Card 1135: Claude refused a request for extra usage, whose allowance resets at the start of next
 * month. BroCrew held every agent message to Claude until then, though the plan's own 5-hour and
 * weekly windows were far from full, and told the giver the limit lifted on 1 January.
 *
 * Fake values only: a provider double, no sign-in.
 */
const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/** What the Claude adapter records for a refused frame of this window, resetting in a week. */
function refusedOn(rateLimitType: string) {
  const resetsAt = Math.floor(Date.now() / 1000) + 7 * 86_400
  return normalizeMessage({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected', rateLimitType, resetsAt },
    session_id: 'fictional',
  } as unknown as SDKMessage).filter((event) => event.type === 'error')
}

describe('an extra-usage refusal holds no work', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  const window = new RecordingSink(sinkOwnerId({ id: 1 }))
  let counter = 0

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-1632-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-1632-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db)
    handles = []
    counter = 0
    host = usageLimitHost(
      { userData, db, store, handles, issued: new FakeProviderSessions() },
      { newSessionId: () => `sess_${String(++counter)}` },
    )
  })

  afterEach(() => closeHostFixtureFailFast([host], db, userData, root))

  const { anIdleConversation } = usageLimitConversations(() => ({
    host,
    store,
    root,
    handles,
    window,
  }))

  /** Another conversation's refused turn, recorded as the adapter words it. */
  function recorded(events: ReturnType<typeof refusedOn>): void {
    store.create({
      id: 'sess_refused',
      provider: 'claude',
      cwd: root,
      approvalMode: 'ask',
      profileId: 'default',
    })
    events.forEach((event, at) => store.append('sess_refused', at, event, Date.now()))
  }

  it('an agent’s message goes straight in after Claude refused extra usage', async () => {
    const id = await anIdleConversation()
    recorded(refusedOn('overage'))
    const outcome = await host.queueMessage(id, 'the app has news for it', THE_APP_ITSELF)
    expect(outcome.outcome).toBe('sent')
    expect(host.whyWhatIsHeldWaits(id)).toBeNull()
  })

  it('the control: a refusal of the plan’s 5-hour window still holds it', async () => {
    const id = await anIdleConversation()
    recorded(refusedOn('five_hour'))
    const outcome = await host.queueMessage(id, 'the app has news for it', THE_APP_ITSELF)
    expect(outcome.outcome).toBe('queued')
    expect(host.whyWhatIsHeldWaits(id)).toContain('Claude’s usage limit is reached')
  })
})
