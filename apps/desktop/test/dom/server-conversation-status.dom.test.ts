import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { META, mount, paneProps, record, windowCleanup } from './harness'

afterEach(windowCleanup())

const header = (liveness: object, onCheckStatus = vi.fn()) => {
  mount(SessionHeader, {
    session: { ...META, liveness: { state: 'live', since: 0, ...liveness } },
    status: 'working',
    facets: { doing: 'working' },
    onCheckStatus,
  })
  return onCheckStatus
}

it('a disconnected conversation says so, and Check again asks the server', async () => {
  const checkStatus = header({ state: 'disconnected' })
  await expect.element(page.getByText('Disconnected.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Check again', exact: true }).click()
  expect(checkStatus).toHaveBeenCalledOnce()
})

it('Stop requested stays on the header until the server confirms it', async () => {
  header({ state: 'disconnected', stopRequested: true })
  await expect.element(page.getByText('Stop requested', { exact: true })).toBeVisible()
})

it('a connected conversation shows neither', async () => {
  header({ state: 'live' })
  await expect.element(page.getByText('Disconnected.', { exact: true })).not.toBeInTheDocument()
  await expect.element(page.getByText('Stop requested', { exact: true })).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('button', { name: 'Check again', exact: true }))
    .not.toBeInTheDocument()
})

it('the conversation below stays where it is when its server is lost and comes back', () => {
  const props = { status: 'working', facets: { doing: 'working' } }
  const withServer = (state: string) =>
    h(SessionHeader, { ...props, session: { ...META, liveness: { state, since: 0 } } } as never)
  const { all } = mount(
    defineComponent(() => () => h('div', [withServer('live'), withServer('disconnected')])),
    {},
  )
  const [live, disconnected] = all('session-header').map((one) => one.offsetHeight)
  expect(live).toBeGreaterThan(0)
  expect(disconnected).toBe(live)
})

it('while its server is asked, a conversation says so instead of Disconnected', async () => {
  header({ state: 'disconnected', checking: true })
  await expect.element(page.getByText('Checking…', { exact: true })).toBeVisible()
  await expect.element(page.getByText('Disconnected.', { exact: true })).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('button', { name: 'Check again', exact: true }))
    .not.toBeInTheDocument()
})

it.each([
  { says: { checking: true as const }, words: 'Checking…' },
  { says: {}, words: 'Check again before sending.' },
  {
    says: { detail: "The server didn't answer in time." },
    words: "The server didn't answer in time.",
  },
])(
  'the message field says "$words", and nothing under the header moves the page',
  async ({ says, words }) => {
    const reading = record([{ type: 'status', state: 'idle' }])
    reading.phase = 'recorded'
    reading.meta = {
      ...META,
      liveness: { state: 'disconnected', since: 0, ...says },
    }
    const view = mount(
      ConversationPane,
      paneProps({ record: reading, listedState: { is: 'active' } }),
    )
    await nextTick()
    expect(view.q('send-blocked').textContent).toContain(words)
    expect(view.host.querySelector('.liveness-detail')).toBeNull()
  },
)
