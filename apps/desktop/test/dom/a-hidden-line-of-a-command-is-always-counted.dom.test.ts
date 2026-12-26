import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { page as browser } from 'vitest/browser'
import { defineComponent, h, nextTick, reactive } from 'vue'
import AttentionQueue from '../../src/renderer/src/components/AttentionQueue.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { attentionQueue } from '../../src/renderer/src/lib/attention'
import { mount, paneProps, record, visible, windowCleanup, type Mounted } from './harness'

/**
 * Nobody approves a command whose end is hidden without a word: whenever a line of it is out of
 * view, the question says how many are, at any width, turned, with larger letters, and when the
 * command grows while the question stands there. Opened, all of it stands there.
 */

afterEach(windowCleanup())

const COMMAND = [
  'cd "/home/sam/Projekte/Bäckerei Übergröße & Söhne GmbH — Jahresabschluss 2026"',
  'for f in Anlagen/*.md; do sed -n "1,40p" "$f" >> zusammenfassung-der-rueckstellungen-fuer-gewaehrleistungsverpflichtungen.txt; done',
  ...[1, 2, 3, 4, 5, 6].map((one) => `sort -u teil-${String(one)}.txt >> ergebnis.txt`),
  'rm -f zusammenfassung-der-rueckstellungen-fuer-gewaehrleistungsverpflichtungen.txt',
].join(' && ')

const asks = (detail: string) =>
  ({
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    asks: 'run-a-command',
    action: 'Bash',
    detail,
    scope: {
      agentFolder: '/home/sam/data/provider-homes/default/pruefung/W316',
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'],
      underDisclosed: false,
    },
  }) as unknown as Extract<TranscriptEvent, { type: 'permission_request' }>

const waits = { type: 'status', state: 'waiting_permission' } as TranscriptEvent
/** Six drawn frames, however long a busy machine takes for them: a refit needs three. */
const settles = async () => {
  for (let frame = 0; frame < 6; frame += 1)
    await new Promise((resolve) => requestAnimationFrame(resolve))
}

/** The bottoms of the lines a text is drawn in, as far as `inside` takes them. */
function linesOf(box: HTMLElement, inside: (bottom: number) => boolean): number {
  const lines = new Set<number>()
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    const text = document.createRange()
    text.selectNodeContents(node)
    for (const { bottom, width } of text.getClientRects())
      if (width > 0 && inside(bottom)) lines.add(Math.round(bottom))
  }
  return lines.size
}

/** The lines of the command below the edge of its start, without those its end shows. */
function hiddenLines(m: Mounted): number {
  const box = m.q('permission-detail')
  const edge = box.getBoundingClientRect().bottom + 1
  const below = linesOf(box, (bottom) => bottom > edge)
  const end = m.all('cut-text-end')[0]
  if (end === undefined) return below
  const shown = end.getBoundingClientRect()
  expect(
    linesOf(end, (bottom) => bottom > shown.bottom + 1),
    'the last line is cut',
  ).toBe(0)
  return below - linesOf(end, (bottom) => bottom > shown.top + 2)
}

function saysWhatIsHidden(m: Mounted, where: string): number {
  const hidden = hiddenLines(m)
  const more = m.all('cut-text-more')[0]
  if (hidden === 0) {
    expect(more, `${where}: nothing is hidden`).toBeUndefined()
    return 0
  }
  expect(more, `${where}: ${String(hidden)} lines are hidden without a word`).toBeDefined()
  expect(visible(more!), where).toBe(true)
  expect(more!.textContent!.trim(), where).toBe(`Show ${String(hidden)} more lines`)
  expect(hidden, `${where}: hiding so few takes more room than showing them`).toBeGreaterThan(2)
  return hidden
}

const PHONES = [280, 300, 320, 333, 360, 375, 390, 412, 430]
const WINDOWS = [500, 640, 768, 900, 1100, 1300]

/** Draws one question; `size` gives it another place to stand in, as a turned phone would. */
type Drawn = { m: Mounted; size: (width: number, height: number) => Promise<void> }
const inAConversation = async (rec: ReturnType<typeof record>, touch: boolean): Promise<Drawn> => {
  const m = mount(ConversationPane, paneProps({ record: rec, touch }), { width: 390, height: 640 })
  const size = async (width: number, height: number) => {
    await browser.viewport(width, height)
    Object.assign(m.host.style, { width: `${String(width)}px`, height: `${String(height)}px` })
    await settles()
  }
  return { m, size }
}
const onWaitingOnYou = async (rec: ReturnType<typeof record>): Promise<Drawn> => {
  const List = defineComponent(() => () => {
    const requests = attentionQueue([rec], () => 'waiting: permission')
    return h(AttentionQueue, { requests, now: Date.now() })
  })
  const m = mount(List, {}, { width: 390 })
  const size = async (width: number, height: number) => {
    await browser.viewport(width, height)
    m.host.style.width = `${String(width)}px`
    await settles()
  }
  return { m, size }
}

it.each([
  { where: 'a conversation on a phone', widths: PHONES, touch: true, draw: inAConversation },
  { where: 'a conversation in a window', widths: WINDOWS, touch: false, draw: inAConversation },
  { where: 'Waiting on you, on a phone', widths: PHONES, touch: true, draw: onWaitingOnYou },
  { where: 'Waiting on you, in a window', widths: WINDOWS, touch: false, draw: onWaitingOnYou },
])('$where', async ({ widths, touch, draw }) => {
  const rec = reactive(record([asks(COMMAND), waits])) as ReturnType<typeof record>
  const { m, size } = await draw(rec, touch)
  await nextTick()
  let most = 0
  const check = (where: string) => (most = Math.max(most, saysWhatIsHidden(m, where)))

  for (const width of widths)
    for (const height of touch ? [568, 844] : [574, 900]) {
      await size(width, height)
      check(`${String(width)} × ${String(height)}`)
      await size(height, width)
      check(`turned, ${String(height)} × ${String(width)}`)
    }

  await size(touch ? 390 : 900, 700)
  for (const letters of [16, 21, 12]) {
    m.host.style.setProperty('--type-caption', `${String(letters)}px`)
    await settles()
    check(`letters of ${String(letters)} px`)
  }

  const item = rec.transcript.items.find((one) => one.kind === 'permission')!
  for (const times of [2, 4]) {
    item.request.detail = Array.from({ length: times }, () => COMMAND).join(' && ')
    await settles()
    check(`the command ${String(times)} times as long`)
  }
  item.request.detail = 'ls'
  await settles()
  expect(saysWhatIsHidden(m, 'a short one')).toBe(0)
  expect(most, 'nothing was ever hidden, so nothing was tried').toBeGreaterThan(5)

  // Opened, all of it stands there, and nothing of it is in a scroll of its own.
  item.request.detail = Array.from({ length: 3 }, () => COMMAND).join('\n')
  await size(widths[0]!, 568)
  m.q('cut-text-more').click()
  await settles()
  const isWhole = (where: string) => {
    expect(m.all('cut-text-more'), where).toHaveLength(0)
    expect(hiddenLines(m), where).toBe(0)
    const box = m.q('permission-detail')
    expect(box.scrollHeight, where).toBeLessThanOrEqual(box.clientHeight + 1)
  }
  isWhole('opened')
  for (const width of widths) {
    await size(width, 568)
    isWhole(`opened, ${String(width)}`)
  }
  item.request.detail = Array.from({ length: 5 }, () => COMMAND).join('\n')
  await settles()
  isWhole('opened, and longer since')
})

// Around the edge: 3 and 4 lines where little fits, and a line or two more than 40% of the window.
it.each([
  { where: 'a conversation', draw: inAConversation },
  { where: 'Waiting on you', draw: onWaitingOnYou },
])('$where: a line is only hidden where that makes room', async ({ where, draw }) => {
  const rec = reactive(record([asks('ls'), waits])) as ReturnType<typeof record>
  const { m, size } = await draw(rec, false)
  const item = rec.transcript.items.find((one) => one.kind === 'permission')!
  for (const height of [300, 420, 900]) {
    await size(900, height)
    let cut = 0
    for (let count = 1; count <= 28; count += 1) {
      item.request.detail = Array.from({ length: count }, (_, n) => `echo ${String(n)}`).join('\n')
      await settles()
      if (saysWhatIsHidden(m, `${where}, ${String(count)} lines at ${String(height)}`) > 0) cut += 1
    }
    expect(cut, `${where}: nothing was cut at ${String(height)}`).toBeGreaterThan(0)
  }
})

it('shows more of it once the window is taller, at the same width', async () => {
  const long = Array.from({ length: 80 }, (_, n) => `echo ${String(n)}`).join('\n')
  const rec = reactive(record([asks(long), waits])) as ReturnType<typeof record>
  const { m, size } = await inAConversation(rec, false)
  await size(900, 1000)
  const before = saysWhatIsHidden(m, 'lower')
  await size(900, 1400)
  expect(saysWhatIsHidden(m, 'taller')).toBeLessThan(before - 5)
})
