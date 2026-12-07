import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import TitleUsage from '../../src/renderer/src/components/TitleUsage.vue'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providerConnectionFixtures, providersBridge } from '../../look/fixtures/providers'
import { mount, unmountAll } from './harness'
import {
  launchReadNaming,
  readSetUpConnections,
  signInConnections,
} from './provider-launch.fixture'
import { usagePills } from './usage-cards'

const agent = (is: 'active' | 'idle') => ({
  sessionId: 'fictional-baker',
  provider: 'claude' as const,
  connectionId: signInConnections()[0]!.id,
  state: { is },
})

afterEach(() => {
  unmountAll()
  forgetClientModelLists()
  railFacts().update({ runningConversations: null })
  Reflect.deleteProperty(window, 'api')
})

it('keeps a chip at 0 while its agent runs idle, and drops it when the agent is stopped', async () => {
  providersBridge()
  window.api.runtime.providerConnections = async () => providerConnectionFixtures()
  window.api.runtime.providerLaunchChoices = launchReadNaming(signInConnections())
  forgetClientModelLists()
  await readSetUpConnections()
  railFacts().update({ runningConversations: [agent('active')] })
  const m = mount(TitleUsage, {}, { width: 900, height: 300 })
  await new Promise((done) => setTimeout(done, 0))
  const counts = async () => {
    await nextTick()
    return usagePills(m).map((pill) => pill.querySelector('.pill-count')!.textContent?.trim())
  }
  expect(await counts()).toEqual(['1'])
  railFacts().update({ runningConversations: [agent('idle')] })
  expect(await counts()).toEqual(['0'])
  railFacts().update({ runningConversations: [agent('active')] })
  expect(await counts()).toEqual(['1'])
  // The connection stays set up; with no process left on it, it has no chip.
  railFacts().update({ runningConversations: [] })
  expect(await counts()).toEqual([])
})
