import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { withAgentLaunch } from '../src/main/agent-launch'
import { addServerConnection } from '../src/main/connections/records'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aDoor, aSignInRecord } from './helpers/a-door'
import { aServiceWorld } from './helpers/a-service-world'
import { deferredRelease } from './helpers/test-timing'
import { fixtureHostPaths, fixtureProviderConfig, RecordingSink } from './lib/host-fixture'

const cwd = '/fictional-work'
const providerHome = '/fictional-provider-home'

function fixture(how: 'drop' | 'quit' | 'approval') {
  const world = aServiceWorld()
  const connection = addServerConnection(world.db, {
    provider: 'codex',
    name: 'Build box',
    host: 'fictional-host',
  })
  const fake = new FakeRuntime('codex')
  const resume = vi.spyOn(fake, 'resume')
  const answerMayLeave = deferredRelease()
  const start = vi.spyOn(fake, 'start').mockImplementation(async (options) => {
    const handle = await FakeRuntime.prototype.start.call(fake, options)
    if (how === 'drop') handle.holdNextTurn()
    if (how === 'quit') {
      const events = handle.events()
      handle.events = async function* () {
        for await (const event of events) {
          if (event.type === 'assistant_message') await answerMayLeave.promise
          yield event
        }
      }
    }
    return handle
  })
  const turns = turnOperations({ runtimeFor: () => fake })
  const bridge = (operations = turns) => {
    const toServer = new PassThrough()
    const toApp = new PassThrough()
    const client = new RemoteLink(toApp, toServer)
    operations.bind(new RemoteLink(toServer, toApp))
    return client
  }
  let client = bridge()
  const door = withAgentLaunch(
    aDoor(() => world.folder, [connection, aSignInRecord('codex'), aSignInRecord('claude')]),
    { resolveCwd: () => world.folder, readProviderConfig: fixtureProviderConfig },
    {
      runtime: () => createRemoteRuntime('codex', client),
      prepare: async () => ({
        cwd,
        providerHome,
        config: fixtureProviderConfig('codex', providerHome),
        memoryNotes: { dir: null, names: [] },
      }),
      files: () => ({
        copy: async (paths) => expect(paths).toEqual([]),
        pathOf: (path) => path,
      }),
    },
  )
  const host = () =>
    new RuntimeHost({
      ...fixtureHostPaths(() => world.folder),
      store: world.store,
      door,
      listProfiles: () => ['brobot'],
      readProviderConfig: () => {
        throw new Error('A server conversation must not read config from this Mac.')
      },
      newSessionId: () => 'fictional-conversation',
    })
  return {
    host,
    world,
    start,
    resume,
    client,
    turns,
    connection,
    nextLink: (restarted = false) => {
      client.close()
      client = bridge(restarted ? turnOperations({ runtimeFor: () => fake }) : turns)
      return client
    },
    answerMayLeave,
    close: () => client.close(),
  }
}

it.each(['drop', 'quit', 'approval'] as const)('recovers after %s', async (how) => {
  const { host, world, start, resume, client, turns, connection, nextLink, close, answerMayLeave } =
    fixture(how)
  let app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const created = await executeRuntimeCommand(app, sink, {
      kind: 'createSession',
      provider: 'codex',
      profileId: 'brobot',
      connectionId: connection.id,
    })
    expect(created).toHaveProperty('sessionId')
    const { sessionId } = created as { sessionId: string }
    const launched = world.store.newestOfType?.(sessionId, 'launched')?.event
    expect(launched).toMatchObject({
      type: 'launched',
      onServer: { connectionId: connection.id, serverSessionKey: expect.any(String) },
    })
    if (launched?.type !== 'launched' || !launched.onServer)
      throw new Error('Missing server launch.')
    const { serverSessionKey } = launched.onServer
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    const handle = await start.mock.results[0]!.value
    const sent = vi.spyOn(handle, 'send')
    const granted = vi.spyOn(handle, 'respondPermission')
    if (how === 'approval')
      await vi.waitFor(() => expect(sink.find('permission_request')).toBeDefined())
    if (how === 'quit') {
      await app.recordOpenForQuit()
      await app.closeAll()
      expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
      app = host()
    } else {
      client.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    }
    expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
    expect(turns.running()).toBe(1)
    expect(start).toHaveBeenCalledOnce()

    expect(await executeRuntimeCommand(app, sink, { kind: 'look', sessionId })).toMatchObject({
      liveness: { state: 'disconnected' },
    })
    if (how === 'drop') {
      expect(
        await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
      ).toMatchObject({ liveness: { state: 'disconnected' } })
    }
    const next = nextLink()
    if (how === 'quit') {
      await handle.interrupt()
      answerMayLeave.release()
      await vi.waitFor(async () =>
        expect(await next.ask('turn.status', { key: serverSessionKey })).toMatchObject({
          status: 'finished',
          answer: { type: 'assistant_message', text: expect.stringContaining('Keep working.') },
          ending: { state: 'interrupted' },
        }),
      )
    }
    const checked = await executeRuntimeCommand(app, sink, {
      kind: 'look',
      sessionId,
      checkStatus: true,
    })
    expect(checked).toMatchObject({ sessionId, connectionId: connection.id })
    if (how === 'quit') expect(checked).toMatchObject({ liveness: { state: 'ended' } })
    if (how === 'drop') {
      expect(checked).toMatchObject({ liveness: { state: 'live' } })
      expect(turns.running()).toBe(1)
      const confirm = deferredRelease()
      const interrupt = handle.interrupt.bind(handle)
      vi.spyOn(handle, 'interrupt').mockImplementationOnce(async () => {
        await confirm.promise
        await interrupt()
      })
      try {
        const stopping = executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBe(true))
        expect(world.store.theOpenTurn(sessionId)).not.toBeNull()
        confirm.release()
        await stopping
      } finally {
        confirm.release()
      }
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.stopRequested).toBeUndefined())
    }
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
    expect(world.store.lastEndedTurn(sessionId)?.how).toBe('it-was-stopped')
    if (how === 'drop')
      await vi.waitFor(() =>
        expect(world.store.newestOfType?.(sessionId, 'status')?.event).toMatchObject({
          state: 'idle',
        }),
      )
    if (how !== 'drop') {
      const answers = world.store
        .events(sessionId)
        .filter(({ event }) => event.type === 'assistant_message')
      expect(answers).toHaveLength(1)
      expect(answers[0]?.event).toMatchObject({ text: expect.stringContaining('Keep working.') })
    }
    if (how === 'approval') {
      const card = sink.find('permission_request')
      if (!card) throw new Error('Missing provider approval.')
      expect(world.store.events(sessionId).map(({ event }) => event)).toContainEqual({
        type: 'request_interrupted',
        requestId: card.id,
      })
    }
    expect(granted).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
    expect(start).toHaveBeenCalledOnce()
    expect(resume).not.toHaveBeenCalled()
    if (how === 'quit') {
      expect(await executeRuntimeCommand(app, sink, { kind: 'resume', sessionId })).toMatchObject({
        sessionId,
        connectionId: connection.id,
        ref: handle.ref,
      })
      expect(resume).toHaveBeenCalledOnce()
      expect(sent).not.toHaveBeenCalled()
    }
    if (how === 'drop') {
      nextLink(true)
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      expect(
        await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
      ).toMatchObject({ liveness: { state: 'ended', detail: 'Server session is gone.' } })
      expect(start).toHaveBeenCalledOnce()
    }
  } finally {
    answerMayLeave.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
})
