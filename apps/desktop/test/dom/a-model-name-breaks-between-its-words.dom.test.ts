import { afterEach, expect, it } from 'vitest'
import ProviderModelsFold from '../../src/renderer/src/components/ProviderModelsFold.vue'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

/** 236 px is what the list gets beside the usage in a window 1200 px wide. */
it('a model name in the short list breaks between its words, not inside one', () => {
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, label: id }))
  const models = [{ id: 'default', label: 'Default (recommended)', resolvesTo: 'a-1', efforts }]
  const list = {
    provider: 'claude',
    notAsked: null,
    standIn: null,
    models,
    lastPicked: null,
    startsOn: null,
  }
  const m = mount(
    ProviderModelsFold,
    {
      provider: 'claude',
      connectionId: 'c1',
      connectionName: 'API key',
      ready: true,
      name: 'Claude',
      lists: { held: () => ({ state: 'answered', list }), read: async () => null },
      modelsRefreshing: false,
    },
    { width: 236, height: 900 },
  )
  const name = m.host.querySelector('.model-name')!
  expect(name.getClientRects().length).toBeGreaterThan(0)
  const text = name.firstChild as Text
  const word = document.createRange()
  word.setStart(text, text.data.indexOf('(recommended)'))
  word.setEnd(text, text.data.indexOf('(recommended)') + '(recommended)'.length)
  expect(word.getClientRects()).toHaveLength(1)
  const row = m.host.querySelector('.model')!
  expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
})
