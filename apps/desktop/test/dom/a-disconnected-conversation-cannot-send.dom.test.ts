import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { META, mount, paneProps, record, unmountAll } from './harness'

afterEach(unmountAll)

function open(
  state: 'live' | 'disconnected',
  error: string | null = null,
  events: readonly object[] = [],
  props: object = {},
) {
  const r = record([{ type: 'status', state: 'idle' }, ...events] as never)
  r.error = error
  r.meta = { ...META, liveness: { ...META.liveness, state, since: 0 } }
  const sent: unknown[][] = []
  const checks: string[] = []
  const Host = defineComponent({
    setup: () => () =>
      h(ConversationPane as Component, {
        ...paneProps({ record: r, draft: 'Fictional words to send.' }),
        onSend: (...args: unknown[]) => sent.push(args),
        onCheckStatus: () => checks.push(r.sessionId),
        ...props,
      }),
  })
  return { view: mount(Host, {}, { width: 1200 }), sent, checks }
}

it('Send is dark while the link is down, and says why', () => {
  const { view, sent } = open('disconnected')
  const button = view.q('send-prompt') as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(view.q('send-blocked').textContent).toContain('Check again before sending.')
  button.click()
  expect(sent).toEqual([])
})

it('has one Check again: in the header on a computer, beside the reason on a phone', () => {
  const here = open('disconnected')
  const named = (view: typeof here.view) =>
    [...view.host.querySelectorAll('button')].filter(
      (button) => button.textContent?.trim() === 'Check again',
    )
  expect(named(here.view)).toHaveLength(1)
  expect(here.view.all('notice-fix')).toHaveLength(0)

  const phone = open('disconnected', null, [], { desktopActions: false, touch: true })
  expect(named(phone.view)).toEqual([phone.view.q('notice-fix')])
  phone.view.q('notice-fix').click()
  expect(phone.checks).toHaveLength(1)
})

it('the same conversation connected sends as before', () => {
  const { view } = open('live')
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  expect(view.all('send-blocked')).toHaveLength(0)
})

it.each(['disconnected', 'live'] as const)(
  'a dropped send adds no second line above the composer while %s',
  (state) => {
    const { view } = open(state, 'Check again before sending.')
    expect(view.all('session-error')).toHaveLength(0)
    expect((view.q('prompt-input') as HTMLTextAreaElement).value).toBe('Fictional words to send.')
    expect(view.all('send-blocked')).toHaveLength(state === 'disconnected' ? 1 : 0)
  },
)

it('any other failure still shows while the link is down', () => {
  const { view } = open('disconnected', 'Fictional refusal.')
  expect(view.q('session-error').textContent).toContain('Fictional refusal.')
})

it('a failure the conversation’s last line already says is not said again above the composer', () => {
  const message = "Claude couldn't start. Try again."
  const details = 'ENOSPC: no space left on device'
  const failed = {
    type: 'error',
    message: 'Claude Code process exited with code 1',
    fatal: true,
    didNotStart: { printed: details },
    presentation: { message, details, level: 'error', terminal: true },
  }
  const { view } = open('live', message, [failed])
  expect(view.all('session-error')).toHaveLength(0)
  expect(view.all('what-the-notice-says').map((one) => one.textContent)).toEqual([message])
  expect(view.all('error-details-text').map((one) => one.textContent)).toEqual([details])
})
