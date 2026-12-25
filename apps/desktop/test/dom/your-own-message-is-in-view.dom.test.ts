import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { applyEvent } from '../../src/renderer/src/lib/transcript'
import { META, mount, paneProps, record, unmountAll } from './harness'
import { scrollLines } from './scroll-lines'

/** A person who scrolled up and sends sees their message; what others write moves nobody. */

afterEach(unmountAll)

const LINES = scrollLines(1, 60).map((one) => one.event)
const SCREENS = [
  { width: 1180, height: 800, touch: false },
  { width: 390, height: 844, touch: true },
]

async function scrolledUp(
  screen: (typeof SCREENS)[number],
  more: TranscriptEvent[] = [],
  onLoadOlder?: () => Promise<void>,
) {
  const talk = reactive(record([...LINES, ...more]))
  if (onLoadOlder) talk.window.hasOlder = true
  const submit = vi.fn(async () => {})
  const m = mount(
    ConversationPane,
    paneProps({ record: talk, draft: 'And then?', submit, touch: screen.touch, onLoadOlder }),
    screen,
  )
  await nextTick()
  const box = m.q('transcript')
  const fromEnd = () => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight)
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  box.scrollTop -= 500
  box.dispatchEvent(new Event('scroll'))
  await nextTick()
  expect(fromEnd()).toBeGreaterThan(400)
  const arrives = async (event: object) => {
    applyEvent(talk.transcript, event as TranscriptEvent)
    await nextTick()
    await nextTick()
  }
  return { m, submit, fromEnd, arrives }
}

it.each(SCREENS)(
  'Send brings the end into view and keeps it there, $width wide',
  async (screen) => {
    const { m, submit, fromEnd, arrives } = await scrolledUp(screen)
    m.q('send-prompt').click()
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    expect(submit).toHaveBeenCalledExactlyOnceWith('And then?', 'now', [])
    await arrives({ type: 'user_turn', text: 'And then?' })
    await arrives({ type: 'assistant_message', text: 'Then you bake it. '.repeat(60) })
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  },
)

it.each(SCREENS)(
  'a message queued while the agent works is in view as well, $width wide',
  async (screen) => {
    const { m, submit, fromEnd, arrives } = await scrolledUp(screen, [
      { type: 'user_turn', text: 'Bake a loaf.' } as TranscriptEvent,
      { type: 'status', state: 'working' } as TranscriptEvent,
    ])
    m.q('queue-prompt').click()
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    expect(submit).toHaveBeenCalledExactlyOnceWith('And then?', 'queue', [])
    await arrives({ type: 'message_queued', messageId: 'msg_1', kind: 'work', text: 'And then?' })
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  },
)

it.each(SCREENS)(
  'older messages that land after Send don’t take the end away, $width wide',
  async (screen) => {
    let land!: () => void
    const older = new Promise<void>((resolve) => (land = resolve))
    const { m, fromEnd } = await scrolledUp(screen, [], () => older)
    m.q('load-older').click()
    await nextTick()
    m.q('send-prompt').click()
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    land()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  },
)

it('the button that starts work after a plan brings its message into view', async () => {
  const ended = vi.fn()
  const talk = reactive(record(LINES))
  talk.meta = { ...META, provider: 'codex', planNeedsGoAhead: true }
  const m = mount(ConversationPane, paneProps({ record: talk, onEndPlanMode: ended }), SCREENS[0])
  await nextTick()
  const box = m.q('transcript')
  const fromEnd = () => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight)
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  box.scrollTop -= 500
  box.dispatchEvent(new Event('scroll'))
  await nextTick()
  expect(fromEnd()).toBeGreaterThan(400)
  m.q('plan-go-ahead-button').click()
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  expect(ended).toHaveBeenCalledOnce()
})

it.each(SCREENS)('words from other agents move nobody, $width wide', async (screen) => {
  const { m, fromEnd, arrives } = await scrolledUp(screen)
  const at = m.q('transcript').scrollTop
  await arrives({
    type: 'user_turn',
    text: 'The dough is ready.',
    relayedFrom: 'sess_ada',
    relayedFromProfile: 'ada',
    says: 'note',
    sent: 'The dough is ready.',
  })
  await arrives({ type: 'assistant_message', text: 'Good, I go on. '.repeat(60) })
  expect(m.q('transcript').scrollTop).toBe(at)
  expect(fromEnd()).toBeGreaterThan(500)
})

it.each(
  SCREENS.flatMap((screen) => [
    { ...screen, first: 'the font' },
    { ...screen, first: 'the scroll' },
  ]),
)(
  'the end stays in view when the font arrives after the text, and $first says so first, $width wide',
  async (screen) => {
    const { m, fromEnd, arrives } = await scrolledUp(screen)
    m.q('send-prompt').click()
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    // A wider font: every line wraps again, and nothing else says so. The browser moves the box along
    // some of the way, or all of it; here it doesn't, so that the follow has to.
    m.q('transcript').style.overflowAnchor = 'none'
    m.q('transcript').style.letterSpacing = '8px'
    expect(fromEnd()).toBeGreaterThan(40)
    // The browser can tell of the follow's own move to the end before it tells of the font.
    if (screen.first === 'the scroll') {
      const loading = vi.spyOn(document.fonts, 'status', 'get').mockReturnValue('loading')
      m.q('transcript').dispatchEvent(new Event('scroll'))
      loading.mockRestore()
    }
    document.fonts.dispatchEvent(new FontFaceSetLoadEvent('loadingdone'))
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    await arrives({ type: 'assistant_message', text: 'Then you bake it. '.repeat(60) })
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  },
)

it.each(SCREENS)(
  'a reader who scrolls up as the font arrives is left there, $width wide',
  async (screen) => {
    const { m, fromEnd } = await scrolledUp(screen)
    m.q('send-prompt').click()
    await expect.poll(fromEnd).toBeLessThanOrEqual(1)
    const box = m.q('transcript')
    box.scrollTop -= 500
    const at = box.scrollTop
    // Before the browser has told anybody about the scroll.
    document.fonts.dispatchEvent(new FontFaceSetLoadEvent('loadingdone'))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(box.scrollTop).toBe(at)
  },
)
