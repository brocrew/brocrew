import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OpencodeRuntime } from '../../../packages/runtime/src/opencode'
import { ScriptedAcp } from '../../../packages/runtime/test/helpers/scripted-opencode-acp'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import { aTurnTheAppCutText } from '../src/main/runtime/host-split/wakes-and-restarts'
import { removeProviderConnection } from '../src/main/connections/records'
import { A_RESTART_LEFT_THE_MESSAGE_WAITING } from '../src/main/restart-disposition'
import { createSessionStore } from '../src/main/db/session-store'
import { theFirstFreeName } from './lib/the-first-free-name'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/** The real adapter and restart path; only the ACP child and model list are scripted. */
describe('an OpenCode turn after the app closes', () => {
  let clock = Date.UTC(2026, 9, 10, 3)
  const scratch = hostsOverAScratchDatabase('brobot2-opencode-restart-', {
    now: () => clock++,
    idsAcrossHosts: true,
    synthetic: true,
  })
  const window = new RecordingSink('webContents:1')
  let models: Server
  let baseUrl: string
  let programs: ScriptedAcp[]
  let removed: boolean

  beforeEach(async () => {
    clock = Date.UTC(2026, 9, 10, 3)
    programs = []
    removed = false
    models = createServer((_request, response) => {
      response.end(JSON.stringify({ data: [{ id: 'small-model' }] }))
    })
    await new Promise<void>((resolve) => models.listen(0, '127.0.0.1', resolve))
    const { port } = models.address() as { port: number }
    baseUrl = `http://127.0.0.1:${String(port)}/v1`
    const insert = scratch.db.prepare(
      `INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, base_url)
       VALUES (?, 'opencode', ?, 'api-key', 'provider-api-key', ?)`,
    )
    for (const name of ['rye', 'oats']) insert.run(`opencode:${name}`, name, baseUrl)
  })

  afterEach(() => models.close())

  const open = () =>
    scratch.host({
      store: createSessionStore(scratch.db, () => clock++, undefined, theFirstFreeName),
      statesMoved: () => {},
      records: (removed ? ['oats'] : ['rye', 'oats']).map((name) => ({
        id: `opencode:${name}`,
        provider: 'opencode',
        name,
        authMethod: 'api-key',
        credentialSource: 'provider-api-key',
        enabled: true,
        baseUrl,
      })),
      turnsTheAppCut: turnsTheAppCutIn(scratch.db),
      startGapMs: 1,
      createRuntime: () =>
        new OpencodeRuntime(
          '/opt/opencode',
          {
            baseUrl,
            apiKey: 'fictional-key',
          },
          () => {
            const program = new ScriptedAcp()
            programs.push(program)
            return program
          },
        ),
    })

  const prompts = (program: ScriptedAcp) =>
    program.requests.filter((one) => one.method === 'session/prompt')

  const working = async () => {
    const host = open()
    const { sessionId: id } = await host.createSession(
      {
        provider: 'opencode',
        connectionId: 'opencode:rye',
        model: 'small-model',
        profileId: 'default',
        cwd: scratch.dir,
        approvalMode: 'auto',
      },
      window,
    )
    await host.send(id, 'Count the rye.', window)
    const first = programs[0]!
    await expect.poll(() => prompts(first).length).toBe(1)
    first.update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Counting' },
    })
    await expect.poll(() => scratch.store.theOpenTurn(id)).not.toBeNull()
    return { host, id, first }
  }

  it('closing an already completed turn adds no ending or cut', async () => {
    const { host, id, first } = await working()
    first.prompt!.resolve({ stopReason: 'end_turn' })
    await expect.poll(() => scratch.store.theOpenTurn(id)).toBeNull()
    const endings = () => scratch.store.events(id).filter(({ event }) => event.type === 'turn')
    const before = endings()
    expect(before).toEqual([
      expect.objectContaining({
        event: expect.objectContaining({ type: 'turn', state: 'completed' }),
      }),
    ])
    await host.closeAll()
    expect(endings()).toEqual(before)
    expect(turnsTheAppCutIn(scratch.db).read().cuts[id]).toBeUndefined()
  })

  it.each([
    ['quit', false, 'kept'],
    ['quit', true, 'kept'],
    ['crash', false, 'kept'],
    ['crash', true, 'kept'],
    ['quit', true, 'removed'],
    ['quit', true, 'moved'],
  ] as const)(
    'after a %s, waiting message: %s, connection: %s',
    async (how, waiting, connection) => {
      const { host, id } = await working()
      if (how === 'crash') {
        expect(turnsTheAppCutIn(scratch.db).read().lives[id]?.identity).toBeNull()
      }
      if (waiting) await host.queueMessage(id, 'Then count the oats.', window)
      if (how === 'quit') {
        await host.closeAll()
        expect(turnsTheAppCutIn(scratch.db).read().cuts[id]?.state).toBe('pending')
      }
      if (connection === 'removed') {
        removed = true
        await removeProviderConnection(
          scratch.db,
          { remove: async () => true },
          { provider: 'opencode', connectionId: 'opencode:rye' },
        )
      } else if (connection === 'moved') {
        scratch.store.setModel(id, 'small-model', 'opencode:oats')
        scratch.store.aPersonSetItsModelOrEffort(id, clock++)
      }
      clock += 5 * 60_000
      const reopened = open()
      await reopened.listConversations()
      if (connection === 'removed') {
        await expect
          .poll(() => turnsTheAppCutIn(scratch.db).read().cuts[id]?.state)
          .toEqual({ ended: 'start-failed' })
        expect(programs).toHaveLength(1)
        expect(scratch.store.connectionOf(id)).toBe('opencode:rye')
        expect(scratch.store.messagesWaitingIn(id)).toHaveLength(1)
        return
      }
      await expect
        .poll(() => ({
          programs: programs.length,
          cut: turnsTheAppCutIn(scratch.db).read().cuts[id]?.state,
        }))
        .toMatchObject({ programs: 2 })
      const second = programs[1]!
      await expect.poll(() => prompts(second).length).toBe(1)
      second.prompt!.resolve({ stopReason: 'end_turn' })
      await expect
        .poll(() => turnsTheAppCutIn(scratch.db).read().cuts[id]?.state)
        .toEqual(waiting && how === 'quit' ? { ended: 'overtaken' } : 'sent')
      await expect.poll(() => scratch.store.messagesWaitingIn(id)).toEqual([])
      const words = prompts(second).map((one) => JSON.stringify(one.params))
      const cut = turnsTheAppCutIn(scratch.db).read().cuts[id]!
      const continueNotice = aTurnTheAppCutText(cut.kind, cut.cutAt, clock, 'opencode')
      expect(words.join('\n').split(continueNotice)).toHaveLength(2)
      if (waiting && how === 'quit') {
        expect(words.join('\n')).toContain('Then count the oats.')
        expect(words.join('\n').split('Then count the oats.')).toHaveLength(2)
      } else if (waiting) {
        expect(words.join('\n')).not.toContain('Then count the oats.')
        expect(
          scratch.store
            .events(id)
            .filter(
              ({ event }) =>
                event.type === 'message_unqueued' && event.text === 'Then count the oats.',
            )
            .map(({ event }) => event),
        ).toEqual([
          expect.objectContaining({
            reason: 'abandoned',
            detail: A_RESTART_LEFT_THE_MESSAGE_WAITING,
          }),
        ])
      }
      expect(
        scratch.store
          .events(id)
          .filter(({ event }) => event.type === 'user_turn' && event.text === 'Count the rye.'),
      ).toHaveLength(1)
      expect(scratch.store.connectionOf(id)).toBe(
        connection === 'moved' ? 'opencode:oats' : 'opencode:rye',
      )
      second.prompt?.resolve({ stopReason: 'end_turn' })
      await expect.poll(() => scratch.store.theOpenTurn(id)).toBeNull()
      await reopened.closeAll()
      await open().listConversations()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(programs).toHaveLength(2)
    },
  )
})
