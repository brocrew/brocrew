import { boxOf, crop, scene } from '../capture'
import { providerConnectionFixtures } from '../fixtures/providers'
import { settle, windowStage } from '../fixtures/window'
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
scene('previous-account', async (stage) => {
  const shown = windowStage({ titleBar: true })
  Object.assign(window.api.runtime, {
    providerConnections: async () => providerConnectionFixtures(),
    providerUsage: async () => ({
      claude: [
        {
          window: 'five_hour',
          period: { word: '5-hour', durationMs: 18e6, bucket: false, bucketName: null },
          connectionId: providerConnectionFixtures()[0]!.id,
          usedPercent: 12,
          resetsAt: Date.now() + 144e5,
          at: Date.now() - 6e4,
        },
        {
          window: 'seven_day',
          period: { word: 'weekly', durationMs: 6048e5, bucket: false, bucketName: null },
          connectionId: providerConnectionFixtures()[0]!.id,
          usedPercent: 31,
          resetsAt: Date.now() + 36e7,
          at: Date.now() - 6e4,
        },
      ],
      codex: [],
      opencode: [],
    }),
  })
  stage.mount(shown, {})
  await settle()
  await settle()
  const id = providerConnectionFixtures()[0]!.id
  facts()
  const cast = useWhoCalledWhom()
  railFacts().update({
    runningConversations: cast.runningConversations.value!.map((row) => ({
      ...row,
      connectionId: id,
    })),
  })
  await settle()
  const pill = document.querySelector<HTMLElement>('[data-cy^="usage-pill-"]')
  await crop('a-title-bar', boxOf(pill?.closest('header') ?? document.querySelector('header')!))
  document.querySelector<HTMLElement>('[data-cy="app-usage"]')!.click()
  await settle()
  const cards = () => document.querySelector('[data-cy="app-usage-cards"]')!
  await crop('b-panel-closed', boxOf(cards()))
  const card = cards().querySelector<HTMLDetailsElement>('details')!
  card.querySelector('summary')!.click()
  await settle()
  await crop('c-panel-open', boxOf(cards()))
})
