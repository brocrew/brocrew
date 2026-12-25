import { expect, it } from 'vitest'
import { createLaunchRegistry } from '../src/main/runtime/launch-registry'
import { EverythingPaused, NOT_KEPT } from '../src/main/runtime/host-split/everything-paused'
import { THE_APP_ITSELF } from './helpers/test-host'

/**
 * Emergency stop ends every provider process: the conversations through their Close, and what the
 * app runs for no conversation (a model list, a sign-in check) through the launch it holds. A
 * later model list may still start.
 */
it('Emergency stop ends the provider launches no conversation holds, and later ones still start', async () => {
  const launches = createLaunchRegistry()
  const modelList = launches.open('claude model probe')
  const conversation = launches.open('session sess_1', 'sess_1')
  const closed: string[] = []
  const pause = new EverythingPaused(() => NOT_KEPT, {
    slots: () => new Map(),
    aPersonStoppedEveryTurn: () => {},
    leftOnTheirServers: () => [],
    stopOnceItsServerIsBack: () => {},
    closesOnceItsServerIsBack: () => false,
    heldAtAStop: () => [],
    interrupt: async () => {},
    close: async (id) => void closed.push(id),
    noteClosed: () => {},
    release: () => {},
    compactBeforeTheNextInput: () => {},
    endProviderReads: () => launches.endWhatNoConversationHolds(),
  })

  await pause.act('endProcesses', THE_APP_ITSELF)

  expect(modelList.signal.aborted).toBe(true)
  expect(conversation.signal.aborted).toBe(false)
  expect(launches.closed).toBe(false)
  expect(launches.open('codex model probe').signal.aborted).toBe(false)
})
