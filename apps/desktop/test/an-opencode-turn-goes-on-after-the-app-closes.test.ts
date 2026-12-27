import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OpencodeRuntime } from '../../../packages/runtime/src/opencode'
import { ScriptedAcp } from '../../../packages/runtime/test/helpers/scripted-opencode-acp'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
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

  beforeEach(async () => {
    clock = Date.UTC(2026, 9, 10, 3)
    programs = []
    models = createServer((_request, response) => {
      response.end(JSON.stringify({ data: [{ id: 'small-model' }] }))
    })
    await new Promise<void>((resolve) => models.listen(0, '127.0.0.1', resolve))
    const { port } = models.address() as { port: number }
    baseUrl = `http://127.0.0.1:${String(port)}/v1`
    scratch.db.prepare(
      `INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, base_url)
       VALUES ('opencode:rye', 'opencode', 'Rye', 'api-key', 'provider-api-key', ?)`,
    ).run(baseUrl)
  })

  afterEach(() => models.close())

  const open = () => scratch.host({
    store: createSessionStore(scratch.db, () => clock++, undefined, theFirstFreeName),
    statesMoved: () => {},
    records: [{
      id: 'opencode:rye', provider: 'opencode', name: 'Rye', authMethod: 'api-key',
      credentialSource: 'provider-api-key', enabled: true, baseUrl,
    }],
    turnsTheAppCut: turnsTheAppCutIn(scratch.db),
    startGapMs: 1,
    createRuntime: () => new OpencodeRuntime('/opt/opencode', { baseUrl }, () => {
      const program = new ScriptedAcp()
      programs.push(program)
      return program
    }),
  })

  const prompts = (program: ScriptedAcp) => program.requests.filter(
    (one) => one.method === 'session/prompt',
  )

  it.each([
    ['quit', false], ['quit', true], ['crash', false], ['crash', true],
  ] as const)(
    'continues once after a %s, waiting message: %s',
    async (how, waiting) => {
      const host = open()
      const { sessionId: id } = await host.createSession({
        provider: 'opencode', connectionId: 'opencode:rye', model: 'small-model',
        profileId: 'default', cwd: scratch.dir, approvalMode: 'auto',
      }, window)
      await host.send(id, 'Count the rye.', window)
      const first = programs[0]!
      await expect.poll(() => prompts(first).length).toBe(1)
      first.update({
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Counting' },
      })
      await expect.poll(() => scratch.store.theOpenTurn(id)).not.toBeNull()
      if (waiting) await host.queueMessage(id, 'Then count the oats.', window)
      if (how === 'quit') {
        await host.closeAll()
        expect(turnsTheAppCutIn(scratch.db).read().cuts[id]?.state).toBe('pending')
      }
      clock += 5 * 60_000
      const reopened = open()
      await reopened.listConversations()
      await expect.poll(() => ({
        programs: programs.length,
        cut: turnsTheAppCutIn(scratch.db).read().cuts[id]?.state,
      })).toMatchObject({ programs: 2 })
      const second = programs[1]!
      await expect.poll(() => prompts(second).length).toBe(1)
      second.prompt!.resolve({ stopReason: 'end_turn' })
      await expect.poll(() => turnsTheAppCutIn(scratch.db).read().cuts[id]?.state).toBe('sent')
      await expect.poll(() => scratch.store.messagesWaitingIn(id)).toEqual([])
      const words = prompts(second).map((one) => JSON.stringify(one.params))
      if (waiting) {
        expect(words.join('\n')).toContain('Then count the oats.')
        expect(words.join('\n').split('Then count the oats.')).toHaveLength(2)
      }
      expect(scratch.store.events(id).filter(({ event }) =>
        event.type === 'user_turn' && event.text === 'Count the rye.',
      )).toHaveLength(1)
      second.prompt?.resolve({ stopReason: 'end_turn' })
      await expect.poll(() => scratch.store.theOpenTurn(id)).toBeNull()
      await reopened.closeAll()
      open()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(programs).toHaveLength(2)
    },
  )
})
