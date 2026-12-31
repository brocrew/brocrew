import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import AssistantMessage from '../../src/renderer/src/components/AssistantMessage.vue'
import SummaryEntry from '../../src/renderer/src/components/SummaryEntry.vue'
import UserMessage from '../../src/renderer/src/components/UserMessage.vue'
import type { PathsHere } from '../../src/renderer/src/composables/useMessagePaths'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { aWaitingPageWithMarkdown } from './a-waiting-page-with-markdown'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  usePersonsQueue().forget()
})

const words = 'وجدت النسخة ديال Web فالمجلد.'
const reply = [
  '## هادي هي الخطة',
  words,
  '',
  'PDF ديالي واجد، شوفو من بعد.',
  '',
  '12 ملف.',
  '',
  'راجع [résultat](https://example.test/) دابا.',
  '',
  'W1.2 تمت المراجعة.',
  '',
  '- راجع `npm run build`.',
  '- Open the file.',
  '- عندك 12 MB فالمجلد /work/menu.pdf.',
  '- Check /work/menu.pdf and 12 MB.',
  '',
  '1. حل الملف الأول.',
  '',
  '2. Open the other file.',
  '',
  '> كتب الملاحظة هنا.',
  '',
  '| الملف | Size |',
  '| --- | --- |',
  '| النتيجة | 12 MB |',
].join('\n')

function mountReply(paths?: PathsHere) {
  const text = ref('Starting')
  const streaming = ref(true)
  const m = mount(
    defineComponent(
      () => () =>
        h(AssistantMessage, {
          paths,
          item: {
            kind: 'assistant',
            id: 'one',
            at: 1,
            text: text.value,
            streaming: streaming.value,
          },
        }),
    ),
    {},
  )
  const body = m.q('assistant-markdown')
  const direction = (selector: string) =>
    Array.from(body.querySelectorAll(selector), (el) => getComputedStyle(el).direction)
  return { m, body, direction, text, streaming }
}

it('reads each block on its own as words arrive, including loose list markers', async () => {
  const { m, body, direction, text, streaming } = mountReply()
  expect(direction('p')).toEqual(['ltr'])
  text.value = reply
  for (const live of [true, false]) {
    streaming.value = live
    await nextTick()
    expect(direction('h2')).toEqual(['rtl'])
    expect(direction('.md-chat > p')).toEqual(['rtl', 'ltr', 'rtl', 'rtl', 'ltr'])
    expect(direction('ul, ol')).toEqual(['rtl', 'rtl'])
    expect(direction('li')).toEqual(Array(6).fill('rtl'))
    for (const item of body.querySelectorAll('li, li > p:first-child')) {
      expect(getComputedStyle(item).unicodeBidi).toBe('plaintext')
    }
    const second = body.querySelectorAll('ul li:nth-child(2), ol li:nth-child(2) p')
    expect(second).toHaveLength(2)
    for (const text of second) {
      const words = document.createRange()
      words.selectNodeContents(text)
      const gap = text.getBoundingClientRect().right - words.getBoundingClientRect().right
      expect(Math.abs(gap)).toBeLessThan(1)
    }
    expect(body.textContent).toContain('12 MB')
    expect(body.textContent).toContain('/work/menu.pdf')
    expect(direction('blockquote')).toEqual(['rtl'])
    expect(direction('th, td')).toEqual(['rtl', 'ltr', 'rtl', 'ltr'])
    expect(direction('code')).toEqual(['ltr'])
    const links = body.querySelectorAll(live ? '.md-chat > p > span' : 'a, .message-link')
    expect(Array.from(links, (link) => link.textContent)).toEqual(['résultat', 'W1.2'])
    for (const link of links) expect(link.hasAttribute('dir')).toBe(false)
    expect(body.querySelectorAll('a, .message-link')).toHaveLength(live ? 0 : 2)
    expect(body.querySelector('code')?.textContent).toBe('npm run build')
    expect(getComputedStyle(m.q('assistant-message')).direction).toBe('ltr')
  }
})

it('uses Arabic link titles to direct lists and paragraphs as a reply finishes', async () => {
  const { body, direction, text, streaming } = mountReply()
  for (const target of ['https://example.test/', 'brocrew://conversation/fictional']) {
    text.value = [
      `- [شكون محتاجني؟](${target})`,
      `- [ملف PDF ديال اليوم.](${target})`,
      '',
      `[تقرير PDF ديال اليوم](${target}) — ready.`,
    ].join('\n')
    for (const live of [true, false]) {
      streaming.value = live
      await nextTick()
      expect(direction('ul, li, .md-chat > p')).toEqual(Array(4).fill('rtl'))
      const labels = live ? 'li > span, p > span' : 'a, .message-link'
      expect(direction(labels)).toEqual(Array(3).fill('rtl'))
      expect(body.querySelectorAll('a, .message-link')).toHaveLength(live ? 0 : 3)
    }
  }
})

it('keeps Arabic titles visible to the browser when web link controls appear', async () => {
  const { body, direction, text, streaming } = mountReply({
    sessionId: 'garden',
    words: { canOpen: true, fileManager: 'Finder', panel: true },
    known: () => undefined,
    ask: () => undefined,
    press: async () => null,
    beside: () => false,
  })
  const title = '[حديقة الربيع](https://example.test/garden)'
  text.value = `${title} fiche.\n\n- ${title}\n- [الخطة](https://example.test/plan)`
  for (const live of [true, false]) {
    streaming.value = live
    await nextTick()
    expect(body.querySelectorAll('[data-cy="message-link-copy"]')).toHaveLength(live ? 0 : 3)
    expect(body.querySelectorAll('[data-cy="message-link-open"]')).toHaveLength(live ? 0 : 3)
    expect(direction('.md-chat > p, ul, li')).toEqual(Array(4).fill('rtl'))
    if (!live) expect(direction('.message-web-text')).toEqual(Array(3).fill('rtl'))
  }
})

const latinFirst = '12 copies — تمت المراجعة.'
const arabicFirst = '12 ملف — ready.'

it('uses the first word after a number for paragraphs and whole lists', () => {
  for (const [first, next, side] of [
    [latinFirst, arabicFirst, 'ltr'],
    [arabicFirst, latinFirst, 'rtl'],
  ] as const) {
    const text = `${first}\n\n- ${first}\n- ${next}`
    const m = mount(AssistantMessage, {
      item: { kind: 'assistant', id: 'sample', at: 1, text, streaming: false },
    })
    const body = m.q('assistant-markdown')
    const blocks = body.querySelectorAll('p, ul, li')
    expect(blocks).toHaveLength(4)
    for (const block of blocks) expect(getComputedStyle(block).direction).toBe(side)
  }
})

it('uses the first word after a number on each line of a plain message', () => {
  const text = `${latinFirst}\n${arabicFirst}`
  const m = mount(UserMessage, { item: { kind: 'user', id: 'one', at: 1, text } })
  const body = m.q('user-message')
  body.style.width = '500px'
  expect(body.textContent).toBe(text)
  const range = document.createRange()
  range.selectNodeContents(body)
  const parts = Array.from(range.getClientRects()).filter((r) => r.width > 0)
  expect(parts[0]!.left).toBeLessThan(parts.at(-1)!.left)
})

it('keeps Latin markers left and lets each paragraph choose on expansion', async () => {
  const m = mount(SummaryEntry, {
    item: {
      kind: 'commandSummary',
      description: 'Read the list.\n\n- First.\n- ثاني.\n\nحل /work/file.pdf دابا.',
    },
  })
  const line = m.q('summary-words')
  expect(getComputedStyle(line).direction).toBe('ltr')
  m.q('command-summary').querySelector('button')!.click()
  await nextTick()
  expect([...line.querySelectorAll('li')].map((el) => getComputedStyle(el).direction)).toEqual([
    'ltr',
    'ltr',
  ])
  const other = line.querySelector('li:last-child')!
  const range = document.createRange()
  range.selectNodeContents(other)
  const gap = range.getBoundingClientRect().left - other.getBoundingClientRect().left
  expect(Math.abs(gap)).toBeLessThan(1)
  expect(getComputedStyle(line.querySelector('.md-chat > p:last-child')!).direction).toBe('rtl')
})

it('keeps the summary label and the clock out of the choice of direction', async () => {
  const m = mount(SummaryEntry, {
    item: { kind: 'turnSummary', status: 'completed', detail: words, needsAction: '', at: 1 },
  })
  const line = m.q('summary-words')
  expect(line.textContent).toBe(`completed · ${words}`)
  for (const expanded of [false, true]) {
    if (expanded) {
      m.q('turn-summary').querySelector('button')!.click()
      await nextTick()
    }
    const lead = line.querySelector('.md-lead')!
    expect(lead?.textContent).toBe('completed ·')
    const detail = lead.nextElementSibling!
    expect(getComputedStyle(line).direction).toBe('ltr')
    expect(getComputedStyle(detail).direction).toBe('rtl')
    expect(lead.getBoundingClientRect().right).toBeLessThan(detail.getBoundingClientRect().left)
    expect(detail.getBoundingClientRect().right).toBeLessThan(
      m.q('summary-time').getBoundingClientRect().left,
    )
  }
})

it('keeps a person’s two lines intact and starts each on its own side', () => {
  const text = words + ' 12 MB\nOpen the file.'
  const m = mount(UserMessage, { item: { kind: 'user', id: 'one', at: 1, text } })
  const body = m.q('user-message')
  expect(body.textContent).toBe(text)
  body.style.width = '500px'
  const lines = document.createRange()
  lines.selectNodeContents(body)
  const parts = Array.from(lines.getClientRects()).filter((r) => r.width > 0)
  expect(parts[0]!.left).toBeGreaterThan(parts.at(-1)!.left)
})

it('reads the question and the typed answer independently in Waiting on you', async () => {
  const m = await aWaitingPageWithMarkdown(800, 900, false, false, words)
  const question = [...m.host.querySelectorAll('p')].find((p) => p.textContent === words)!
  expect(getComputedStyle(question).direction).toBe('rtl')
  const answer = m.q('question-box') as HTMLTextAreaElement
  answer.value = words
  expect(getComputedStyle(answer).direction).toBe('rtl')
  answer.value = 'Oui.'
  expect(getComputedStyle(answer).direction).toBe('ltr')
})
