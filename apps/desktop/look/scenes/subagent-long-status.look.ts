import type { AgentState } from '../../src/shared/agent-state-contracts'
import { scene } from '../capture'
import { settle } from '../fixtures/window'
import { rightPanelStage } from '../fixtures/right-panel'
import { screenFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { facetsOfState } from '../../src/renderer/src/lib/agent-state'
import { agentStateWords } from '../../src/shared/agent-state'

/**
 * 🎨 **The right panel's Sub agents, one of them waiting on an answer** — its state is longer than
 * the chip, beside a short name. Fake data: `fixtures/right-panel.ts`.
 */
scene('subagent-long-status', async (stage) => {
  const panel = rightPanelStage({
    identities: [{ id: 'aid:designer', slug: 'designer', displayName: 'Ada' }],
  })
  const waiting: AgentState = { is: 'waiting-on-an-answer', from: 'BroBot' }
  const cast = useWhoCalledWhom()
  const rail = new Map(cast.railSays.value as Map<string, unknown>)
  rail.set('sess_ada', {
    ...(rail.get('sess_ada') as object),
    facets: facetsOfState(waiting),
    word: agentStateWords(waiting),
  })
  screenFacts().update({
    railSays: rail as never,
    // The conversation's own title, which the card draws under the agent's name.
    readIdentities: async ({ sessionIds }) =>
      sessionIds.map((conversation) => ({
        conversation,
        address: 'W2.1',
        title: conversation === 'sess_ada' ? 'Mobile garden game' : 'Bakery website',
        author: null,
      })),
  })
  const m = stage.mount(panel, {})
  await settle()
  // The sub agents are cards far down the panel: bring them into the picture.
  m.q('cast-sub-agents').scrollIntoView({ block: 'start' })
  await settle()
})
