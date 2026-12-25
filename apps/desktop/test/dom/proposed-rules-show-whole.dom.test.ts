import { afterEach, expect, it } from 'vitest'
import StandingRuleAsk from '../../src/renderer/src/components/StandingRuleAsk.vue'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it('all the rules an agent proposes stand above Approve, with none out of sight in their box', () => {
  const text = Array.from({ length: 20 }, (_, i) => `- Fictional rule ${i + 1}.`).join('\n')
  const m = mount(
    StandingRuleAsk,
    { why: 'A fictional reason.', text, cy: 'ask', approveCy: 'approve', refuseCy: 'refuse' },
    { width: 390, height: 900 },
  )
  const rules = m.host.querySelector<HTMLElement>('.ask-text')!
  expect(rules.textContent).toContain('Fictional rule 20.')
  expect(rules.scrollHeight).toBeLessThanOrEqual(rules.clientHeight)
  expect(rules.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    m.q('approve').getBoundingClientRect().top,
  )
})

it('Approve and Refuse stay in reach while long rules are read', () => {
  const text = Array.from({ length: 200 }, (_, i) => `- Fictional rule ${i + 1}.`).join('\n')
  const m = mount(
    StandingRuleAsk,
    { why: 'A fictional reason.', text, cy: 'ask', approveCy: 'approve', refuseCy: 'refuse' },
    { width: 390, height: 500 },
  )
  Object.assign(m.host.style, { display: 'block', overflow: 'auto' })
  const page = m.host.getBoundingClientRect()
  for (const place of [0, 1_500]) {
    m.host.scrollTop = place
    expect(m.host.scrollTop).toBe(place)
    for (const answer of ['approve', 'refuse']) {
      const at = m.q(answer).getBoundingClientRect()
      expect(at.top).toBeGreaterThanOrEqual(page.top)
      expect(at.bottom).toBeLessThanOrEqual(page.bottom)
    }
  }
})
