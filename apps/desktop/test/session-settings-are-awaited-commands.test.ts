import { describe, expect, it } from 'vitest'
import type { SessionSettingRows } from '../src/main/database/session-settings'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W5a: what a conversation's settings write is on its row by the time the door answers.
 * Every expectation reads the row the moment the caller answers. The
 * second run makes each command start a turn later, as it will once the writer runs on its own
 * worker, so a caller that does not await one answers before its write.
 */
const scratch = hostsOverAScratchDatabase('fictional-session-settings-')

interface SettingsRow {
  readonly approval_mode: string
  readonly plan_mode: number
  readonly plan_ended_at: number | null
  readonly model: string | null
  readonly reasoning_effort: string | null
  readonly model_or_effort_set_by_a_person_at: number | null
}

function rowOf(sessionId: string): SettingsRow {
  return scratch.db
    .prepare(
      `SELECT approval_mode, plan_mode, plan_ended_at, model, reasoning_effort,
              model_or_effort_set_by_a_person_at
         FROM provider_session WHERE id = ?`,
    )
    .get(sessionId) as SettingsRow
}

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function aTurnLater(rows: SessionSettingRows): SessionSettingRows {
  return {
    keepAPersonsChoice: async (...said) => (await later(), rows.keepAPersonsChoice(...said)),
    setApprovalMode: async (...said) => (await later(), rows.setApprovalMode(...said)),
    startPlanMode: async (...said) => (await later(), rows.startPlanMode(...said)),
    endPlanMode: async (...said) => (await later(), rows.endPlanMode(...said)),
    setDefaultApprovalMode: async (...said) => (
      await later(),
      rows.setDefaultApprovalMode(...said)
    ),
    keepAnEarlierReport: async (...said) => (await later(), rows.keepAnEarlierReport(...said)),
  }
}

const A = { model: 'fake-claude-a', reasoningEffort: 'high' }

async function running(
  host: RuntimeHost,
  window: RecordingSink,
  more: { provider?: 'claude' | 'codex'; planMode?: boolean } = {},
): Promise<string> {
  const provider = more.provider ?? 'claude'
  const planMode = more.planMode === undefined ? {} : { planMode: more.planMode }
  const { sessionId } = await host.createSession(
    provider === 'claude' ? { provider, ...A, ...planMode } : { provider, ...planMode },
    window,
  )
  return sessionId
}

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  const aHost = () => made(scratch.host())

  /** A conversation nothing runs: made by one host, then read by the next one after a relaunch. */
  async function resting(window: RecordingSink): Promise<{ host: RuntimeHost; sessionId: string }> {
    const first = scratch.host()
    const sessionId = await running(first, window)
    await first.closeAll()
    return { host: aHost(), sessionId }
  }

  it('a running conversation’s approval mode', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    await host.setApprovalMode(sessionId, 'auto', window)
    expect(rowOf(sessionId).approval_mode).toBe('auto')
  })

  it('a resting conversation’s approval mode, for its next start', async () => {
    const window = new RecordingSink('webContents:1')
    const { host, sessionId } = await resting(window)
    await host.setApprovalMode(sessionId, 'auto', window)
    expect(rowOf(sessionId).approval_mode).toBe('auto')
  })

  it('a running conversation’s model, with the effort it runs at and the person’s mark', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    await host.setSessionSetting(sessionId, { kind: 'model', model: 'fake-claude-b' }, window)
    expect(rowOf(sessionId)).toMatchObject({ model: 'fake-claude-b', reasoning_effort: null })
    expect(rowOf(sessionId).model_or_effort_set_by_a_person_at).not.toBeNull()
  })

  it('a running conversation’s effort, with the person’s mark', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    await host.setSessionSetting(sessionId, { kind: 'reasoningEffort', effort: 'low' }, window)
    expect(rowOf(sessionId)).toMatchObject({ model: A.model, reasoning_effort: 'low' })
    expect(rowOf(sessionId).model_or_effort_set_by_a_person_at).not.toBeNull()
  })

  it('a resting conversation’s model, with the person’s mark', async () => {
    const window = new RecordingSink('webContents:1')
    const { host, sessionId } = await resting(window)
    await host.setSessionSetting(sessionId, { kind: 'model', model: 'fake-claude-b' }, window)
    expect(rowOf(sessionId)).toMatchObject({ model: 'fake-claude-b', reasoning_effort: null })
    expect(rowOf(sessionId).model_or_effort_set_by_a_person_at).not.toBeNull()
  })

  it('planning turned on', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    await host.setSessionSetting(sessionId, { kind: 'planMode', on: true }, window)
    expect(rowOf(sessionId)).toMatchObject({ plan_mode: 1, plan_ended_at: null })
  })

  it('planning left with nothing said', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window, { provider: 'codex', planMode: true })
    await host.endPlanMode(sessionId, window)
    expect(rowOf(sessionId).plan_ended_at).not.toBeNull()
  })

  it.each([
    ['with words', 'Start the fictional work.'],
    ['with no words', undefined],
  ])(
    'a go-ahead %s whose row fails did not happen: the same press works once it can be written',
    async (_name, words) => {
      const host = aHost()
      const window = new RecordingSink('webContents:1')
      const sessionId = await running(host, window, { provider: 'codex', planMode: true })
      const saidTo = () =>
        scratch.store
          .events(sessionId)
          .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
      scratch.db.exec(`
        CREATE TEMP TRIGGER stop_plan_save BEFORE UPDATE OF plan_ended_at ON provider_session
        WHEN NEW.plan_ended_at IS NOT NULL
        BEGIN SELECT RAISE(ABORT, 'fictional plan write was interrupted'); END
      `)
      try {
        await expect(host.endPlanMode(sessionId, window, words)).rejects.toThrow(
          'fictional plan write was interrupted',
        )
      } finally {
        scratch.db.exec('DROP TRIGGER stop_plan_save')
      }
      expect(rowOf(sessionId)).toMatchObject({ plan_mode: 1, plan_ended_at: null })
      expect(saidTo()).toEqual([])

      await host.endPlanMode(sessionId, window, words)

      expect(rowOf(sessionId).plan_ended_at).not.toBeNull()
      await expect.poll(saidTo).toEqual(words === undefined ? [] : [words])
    },
  )

  it('the approval mode new conversations start with', async () => {
    const host = aHost()
    expect(await host.setDefaultApprovalMode('auto')).toEqual({ defaultApprovalMode: 'auto' })
    expect(scratch.store.defaultApprovalMode()).toBe('auto')
  })

  it('a failed write is said in the conversation and refuses the change', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    scratch.db.exec(`
      CREATE TEMP TRIGGER stop_mode_save BEFORE UPDATE OF approval_mode ON provider_session
      BEGIN SELECT RAISE(ABORT, 'fictional mode write was interrupted'); END
    `)
    try {
      await expect(host.setApprovalMode(sessionId, 'auto', window)).rejects.toThrow(
        'fictional mode write was interrupted',
      )
    } finally {
      scratch.db.exec('DROP TRIGGER stop_mode_save')
    }
    expect(rowOf(sessionId).approval_mode).toBe('ask')
    expect(window.events()).toContainEqual(expect.objectContaining({ type: 'error', fatal: false }))
  })
}

describe('a conversation setting is on its row when its door answers', () => {
  theCases((host) => host)
})

describe('…when each setting’s write starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as { settingRows: SessionSettingRows }
    at.settingRows = aTurnLater(at.settingRows)
    return host
  })
})
