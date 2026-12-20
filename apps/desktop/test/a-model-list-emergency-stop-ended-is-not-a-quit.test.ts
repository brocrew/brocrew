import { expect, it } from 'vitest'
import type { AgentRuntime } from '@brobot2/runtime'
import { createLaunchRegistry, type LaunchRegistry } from '../src/main/runtime/launch-registry'
import { ModelProbe } from '../src/main/runtime/host-split/model-probe'

/** A model list that waits until its launch is ended, then fails as an ended read does. */
async function aModelListEndedBy(end: (launches: LaunchRegistry) => void) {
  const launches = createLaunchRegistry()
  const runtime = {
    listModels: ({ signal }: { signal?: AbortSignal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () =>
          reject(new Error('Query closed before response received')),
        )
      }),
  } as unknown as AgentRuntime
  const probe = new ModelProbe(
    () => ({
      door: {
        chosen: () => ({ id: 'fictional-connection' }),
        launch: async () => ({ folder: '/fictional/home', runtime }),
      } as never,
    }),
    {
      launches: () => launches,
      openHomeLaunch: async (_provider, _profileId, what) => launches.open(what),
      howAFailureReads: (error) => String((error as Error).message),
    },
  )
  const asked = probe.askProviderForModels('claude', 'default')
  await new Promise((resolve) => setTimeout(resolve, 20))
  end(launches)
  return asked
}

it('a model list Emergency stop ended reads as a list that did not load, not as BroCrew closing', async () => {
  expect(await aModelListEndedBy((l) => l.endWhatNoConversationHolds())).toMatchObject({
    ok: false,
    reason: 'refused',
  })
})

it('a model list a quit ended still reads as BroCrew closing', async () => {
  expect(await aModelListEndedBy((l) => l.closeAdmission())).toEqual({
    ok: false,
    reason: 'closing',
  })
})
