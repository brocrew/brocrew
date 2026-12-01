import { expect, it, vi } from 'vitest'
import { CodexRuntime } from '@brobot2/runtime/codex'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { RecordingSink } from './lib/host-fixture'
import { ScriptedAppServer } from './lib/scripted-codex-host'

const fixture = hostsOverAScratchDatabase('fictional-late-tool-')

it.each(['idle', 'replacement', 'interrupt', 'unmatched'] as const)(
  'keeps a completed tool and its turn attribution after its turn ended (%s)',
  async (when) => {
    let server!: ScriptedAppServer
    const host = fixture.host({
      createRuntime: () =>
        new CodexRuntime((context) => {
          server = new ScriptedAppServer(context.providerHome)
          return server
        }),
    })
    const window = new RecordingSink()
    const { sessionId } = await host.createSession({ provider: 'codex', cwd: fixture.dir }, window)
    await host.send(sessionId, 'Inspect the fictional orchard.', window)
    const firstTurn = server.lastTurn
    const item =
      when === 'interrupt'
        ? {
            type: 'mcpToolCall',
            id: 'late-work',
            server: 'brobot',
            tool: 'update_work',
            arguments: { status: 'The fictional inspection finished.' },
          }
        : {
            type: 'commandExecution',
            id: 'late-work',
            command: 'printf pear',
            cwd: fixture.dir,
            processId: '42',
          }
    if (when !== 'unmatched') {
      server.announce('item/started', { item: { ...item, status: 'inProgress' } })
      await vi.waitFor(() =>
        expect(fixture.store.events(sessionId).some((row) => row.event.type === 'tool_call')).toBe(
          true,
        ),
      )
    }
    const callTurn = fixture.db
      .prepare("SELECT turn_id FROM events WHERE session_id = ? AND type = 'tool_call'")
      .get(sessionId) as { turn_id: string } | undefined
    if (when === 'interrupt') await host.interrupt(sessionId, window)
    else server.end(firstTurn, 'completed')
    await vi.waitFor(() => expect(fixture.store.recordedOne(sessionId)?.status).toBe('idle'))
    if (when === 'replacement' || when === 'unmatched') {
      await host.send(sessionId, 'Keep inspecting the fictional orchard.', window)
      expect(fixture.store.recordedOne(sessionId)?.status).toBe('working')
    }
    const currentTurn = fixture.db
      .prepare('SELECT id AS turn_id FROM turn WHERE session_id = ? AND closed_at IS NULL')
      .get(sessionId) as { turn_id: string } | undefined
    if (when === 'replacement') {
      expect(currentTurn).toBeDefined()
      expect(currentTurn).not.toEqual(callTurn)
    }
    const state = fixture.store.recordedOne(sessionId)?.status
    const before = fixture.store.events(sessionId).filter((row) => row.event.type === 'turn')
    server.announce('item/completed', {
      turnId: firstTurn,
      item: {
        ...item,
        status: 'completed',
        aggregatedOutput: 'A pear was found.',
        exitCode: 0,
        result: { content: [{ type: 'text', text: 'Recorded the fictional status.' }] },
      },
    })
    server.announce('thread/tokenUsage/updated', {
      tokenUsage: { total: { totalTokens: 3 }, last: { totalTokens: 3 } },
    })
    await vi.waitFor(() =>
      expect(
        fixture.store.events(sessionId).filter((row) => row.event.type === 'tool_result'),
      ).toHaveLength(1),
    )
    const result = fixture.store.events(sessionId).find((row) => row.event.type === 'tool_result')!
    expect(result.event).toMatchObject({ type: 'tool_result', id: 'late-work', ok: true })
    expect(window.messages.some((row) => row.ordinal === result.ordinal)).toBe(true)
    expect(
      fixture.db
        .prepare("SELECT turn_id FROM events WHERE session_id = ? AND type = 'tool_result'")
        .get(sessionId),
    ).toEqual(when === 'unmatched' ? currentTurn : callTurn)
    expect(fixture.store.recordedOne(sessionId)?.status).toBe(state)
    expect(fixture.store.events(sessionId).filter((row) => row.event.type === 'turn')).toEqual(
      before,
    )

    const transcript = createTranscript()
    for (const row of fixture.store.events(sessionId)) applyEvent(transcript, row.event, row.at)
    const tools = transcript.items.filter((row) => row.kind === 'tool')
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ callId: 'late-work', result: { ok: true } })
    if (when === 'unmatched') expect(tools[0]).toMatchObject({ name: '(result without a call)' })
  },
)
