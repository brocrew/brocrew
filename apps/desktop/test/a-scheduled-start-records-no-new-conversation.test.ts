import { expect, it, vi } from 'vitest'
import { resolveProviderConnection } from '../src/main/connections/records'
import type { RuntimeHost, RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { withADoor, type DoorPieces } from './helpers/a-door'
import { local } from './lib/scheduled-wall-time'
import { aWakeUpWorld } from './lib/wake-up-world'
import { ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import { waitFor } from './scheduled-jobs-provider-fixture'

const world = aWakeUpWorld()

it('a start made for a scheduled job makes no conversation and runs on the one recorded', async () => {
  const connectionFor = vi.fn<NonNullable<DoorPieces['connectionFor']>>((provider, connectionId) =>
    resolveProviderConnection(world.db, {
      provider,
      connectionId,
      keySaved: true,
      signInHeld: () => false,
    }),
  )
  const linked = (host: RuntimeHost): void => {
    const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
    deps.door = withADoor({ ...deps, connectionFor }).door
  }
  const rows = (): unknown[] =>
    world.db.prepare('SELECT id, connection_id FROM provider_session').all()
  linked(world.host)
  const { sessionId: id } = await world.host.createSession(
    {
      provider: 'claude',
      profileId: 'agent-a',
      approvalMode: 'ask',
      cwd: world.root,
      connectionId: 'claude:api-key',
      model: 'default',
      reasoningEffort: 'medium',
    },
    world.window,
  )
  await world.makes(id, ONE_SHOT_A)
  await world.host.closeAll()
  const before = rows()
  expect(before).toEqual([{ id, connection_id: 'claude:api-key' }])
  connectionFor.mockClear()

  // The job's time passed while the app was down, so the next launch starts the conversation.
  linked(world.restartsAt(local(9, 28, 15, 0)))
  await waitFor(() => world.handlesOf(id).length === 2, 'the conversation to be started')

  expect(rows()).toEqual(before)
  expect(connectionFor).toHaveBeenCalledWith('claude', 'claude:api-key')
})
