import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { boxOf, crop, scene } from '../capture'
import { providersBridge } from '../fixtures/providers'
import { settle } from '../fixtures/window'
import { railFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'

const NAMES: readonly (readonly [string, string, string, boolean, boolean])[] = [
  ['sess_ada', 'Ada', 'W1.2', true, false],
  ['sess_ali', 'Ali', 'W1.3', true, false],
  ['sess_noor', 'Noor', 'W2.1', true, false],
  ['sess_ines', 'Ines', 'W2.4', false, true],
  ['sess_tom', 'Tom', 'W3', false, true],
  ['sess_mina', 'Mina', 'W3.1', false, false],
]
const facts = () => {
  const lists = railFacts()
  lists.update({
    listedConversations: NAMES.map(([sessionId, label, piece]) => ({
      ...(useWhoCalledWhom().listedConversations.value?.[0] ?? {}),
      sessionId,
      label,
      provider: 'claude',
      named: { label: piece, title: label },
    })) as never,
    runningConversations: NAMES.map(([sessionId, , , behind, active]) => ({
      sessionId,
      provider: 'claude',
      connectionId: 'claude:sign-in',
      model: 'claude-opus-5-5',
      reasoningEffort: 'high',
      state: behind
        ? { is: 'in-the-background', what: 'pnpm test' }
        : { is: active ? 'active' : 'idle' },
      ...(behind ? { onThePreviousAccount: true } : {}),
    })) as never,
  })
}
scene('previous-account-settings', async (stage) => {
  providersBridge()
  facts()
  const cast = useWhoCalledWhom()
  const id = (await window.api.runtime.providerConnections())[0]!.id
  railFacts().update({
    runningConversations: cast.runningConversations.value!.map((row) => ({
      ...row,
      connectionId: id,
    })),
  })
  stage.mount(SettingsScreen, { capabilities: null, warnings: null, clock: Date.now() })
  await settle()
  await settle()
  await crop('d-settings', boxOf(document.querySelector('[data-cy="provider-connections"]')!))
})
