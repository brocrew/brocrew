import { afterEach, describe, expect, it } from 'vitest'
import UsageCards from '../../src/renderer/src/components/UsageCards.vue'
import type {
  ConnectionUsage,
  UsageTotals,
} from '../../src/renderer/src/composables/useConnectionUsage'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

/**
 * A provider at its limit says so in the open usage card as the connection page's notice does: with
 * its clock and the warning colour, not as a plain grey line.
 */
const group = (atItsLimit: string | null): ConnectionUsage => ({
  connectionId: 'fictional-claude-subscription',
  key: 'fictional-claude-subscription',
  provider: 'claude',
  connectionName: 'Claude',
  kind: 'subscription',
  onServer: false,
  unmetered: false,
  atItsLimit,
  noWindows: 'Usage not read yet',
  windows: [],
  tightest: null,
  agents: [],
  working: [],
  onThePreviousAccount: new Set(),
  words: 'Claude',
})

const totals: UsageTotals = { open: 0, working: 0, memory: null, unmeasured: null }

const theOpenCard = (atItsLimit: string | null) =>
  mount(
    UsageCards,
    {
      groups: [group(atItsLimit)],
      totals,
      clock: 0,
      openKey: 'fictional-claude-subscription',
    },
    { width: 420, height: 320 },
  )

describe('the open usage card of a provider at its limit', () => {
  it('shows the connection page’s notice, with its clock and the warning colour', () => {
    const m = theOpenCard('At its limit until 4:00 PM')
    const notice = m.q('provider-at-limit')
    expect(notice.textContent?.trim()).toBe('At its limit until 4:00 PM')
    expect(notice.getAttribute('role')).toBe('status')
    expect(notice.querySelector('use')?.getAttribute('href')).toBe('#i-clock')
    const warning = document.createElement('span')
    warning.style.color = 'var(--waiting)'
    m.host.append(warning)
    expect(getComputedStyle(notice).color).toBe(getComputedStyle(warning).color)
    expect(m.host.querySelector('details .quiet')?.textContent ?? '').not.toContain('At its limit')
  })

  it('keeps its plain line where there is no limit and no window', () => {
    const m = theOpenCard(null)
    expect(m.all('provider-at-limit')).toHaveLength(0)
    expect(m.host.querySelector('details .quiet')?.textContent).toBe('Usage not read yet')
  })
})
