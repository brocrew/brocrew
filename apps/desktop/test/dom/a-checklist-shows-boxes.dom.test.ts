import { afterEach, describe, expect, it } from 'vitest'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import MarkdownWords from '../../src/renderer/src/components/MarkdownWords.vue'
import { hasChatWords, plainChatPreview } from '../../src/renderer/src/lib/markdown'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const LONG = 'a long line that needs more than one row in a narrow window, '.repeat(3).trim()
const source = [
  '- [x] Read the notes',
  '- [ ] Write the page',
  '  - [X] **Title** first',
  `  - [ ] ${LONG}`,
  '- An ordinary line',
  '',
  '1. [x] First',
  '2. [ ] Second',
].join('\n')

const surfaces = [
  ['the preview', (text: string) => mount(DocumentBody, { source: text }, { width: 420 }).host],
  ['an answer', (text: string) => mount(MarkdownWords, { text }, { width: 420 }).host],
] as const

const boxesIn = (host: Element) => [...host.querySelectorAll<HTMLElement>('[role="img"]')]

function copied(host: Element): string {
  const selection = getSelection()!
  selection.selectAllChildren(host.querySelector('.md-doc, .md-chat')!)
  return selection.toString()
}

/** The first words beside a checklist box or a bullet. */
function wordsOf(item: Element): Range {
  const range = document.createRange()
  const words = [...item.childNodes].find(
    (one) => one.nodeType === Node.TEXT_NODE && one.textContent!.trim() !== '',
  )!
  range.selectNodeContents(words)
  return range
}

function rowsOf(item: Element): number[] {
  return [...wordsOf(item).getClientRects()].map((rect) => Math.round(rect.left))
}

describe.each(surfaces)('a checklist in %s', (_name, show) => {
  it('has a box for each checklist line, read out as done or not done', () => {
    const boxes = boxesIn(show(source))
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual([
      'done',
      'not done',
      'done',
      'not done',
      'done',
      'not done',
    ])
    expect(boxes.map((box) => box.querySelector('svg') !== null)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ])
  })

  it('draws the box in the place of the bullet, with the written marks out of sight', () => {
    const host = show(source)
    const plain = [...host.querySelectorAll('li')].find((one) => !one.matches('.md-task'))!
    const [first] = boxesIn(host)
    expect(getComputedStyle(first!.closest('li')!).listStyleType).toBe('none')
    expect(getComputedStyle(plain).listStyleType).toBe('disc')
    expect(rowsOf(first!.closest('li')!)[0]).toBe(rowsOf(plain)[0])
    const box = first!.getBoundingClientRect()
    expect(box.width).toBeCloseTo(box.height, 1)
    const marks = document.createRange()
    marks.selectNodeContents(first!.lastChild!)
    expect(marks.getBoundingClientRect().left).toBeGreaterThanOrEqual(box.right)
  })

  it('keeps nested lines further in, and the rows of a long line under each other', () => {
    const host = show(source)
    const [top, , , long] = boxesIn(host).map((box) => box.closest('li')!)
    const rows = rowsOf(long!)
    expect(rows.length).toBeGreaterThan(1)
    expect(new Set(rows).size).toBe(1)
    expect(rows[0]).toBeGreaterThan(rowsOf(top!)[0]!)
  })

  it('keeps the number of a numbered line', () => {
    const numbered = show(source).querySelector('ol > li')!
    expect(getComputedStyle(numbered).listStyleType).toBe('decimal')
    expect(numbered.querySelectorAll('[role="img"]')).toHaveLength(1)
  })

  it('still copies the marks as they were written', () => {
    const text = copied(show(source))
    for (const line of [
      '[x] Read the notes',
      '[ ] Write the page',
      '[X] Title first',
      '[ ] Second',
    ])
      expect(text).toContain(line)
  })

  it('does nothing when a box is pressed', () => {
    const host = show(source)
    const before = host.innerHTML
    const [first] = boxesIn(host)
    first!.click()
    expect(host.innerHTML).toBe(before)
    expect(host.querySelector('input')).toBeNull()
    expect(first!.tabIndex).toBe(-1)
  })

  it('leaves the same marks alone where they are no checklist', () => {
    const text = [
      'A sentence with [x] in it.',
      '',
      '[ ] Not in a list',
      '',
      '- [x](https://example.com/) a link',
      '- \\[x] escaped',
      '- `[x] code`',
      '- [y] another letter',
      '- [x]no space',
      '- # [x] A heading',
      '',
      '```',
      '- [x] in a block of code',
      '```',
    ].join('\n')
    expect(boxesIn(show(text))).toHaveLength(0)
  })

  it('draws a box when there are empty lines between the items', () => {
    const boxes = boxesIn(show('- [x] One\n\n- [ ] Two\n'))
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual(['done', 'not done'])
  })
})

it('keeps checkboxes on the list side and clear of words in either direction', () => {
  const arabic = 'راجع الملف.'
  const french = 'Lire le plan.'
  for (const first of [arabic, french]) {
    const other = first === arabic ? french : arabic
    const text = [
      `- [x] ${first}`,
      `- [ ] ${other}`,
      `  - [ ] ${first}`,
      `  - [x] ${other}`,
      '',
      `1. [ ] ${first}`,
      '',
      `2. [x] ${other}`,
    ].join('\n')
    const { host } = mount(MarkdownWords, { text }, { width: 320 })
    const boxes = boxesIn(host)
    expect(boxes).toHaveLength(6)
    for (const box of boxes) {
      const mark = box.getBoundingClientRect()
      const words = wordsOf(box.closest('li, p')!).getBoundingClientRect()
      expect(words.width).toBeGreaterThan(0)
      if (first === arabic) expect(mark.left).toBeGreaterThan(words.right)
      else expect(mark.right).toBeLessThan(words.left)
    }
  }
})

it.each([12, 15, 24])('keeps the box inside the text at %i px, so no fold cuts it', (size) => {
  const { host } = mount(MarkdownWords, { text: source }, { width: 420 })
  const words = host.querySelector<HTMLElement>('.md-chat')!
  words.style.fontSize = `${size}px`
  const [first] = boxesIn(host)
  expect(first!.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    words.getBoundingClientRect().left,
  )
})

it('covers no words where a list stands on one line', () => {
  const { host } = mount(MarkdownWords, { text: '- [x] Read\n- [ ] Write', compact: true })
  const [, second] = boxesIn(host)
  const words = document.createRange()
  words.selectNodeContents(host.querySelector('li')!.lastChild!)
  expect(second!.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    Math.floor(words.getBoundingClientRect().right),
  )
})

it('shows the marks as they were written in Raw', () => {
  const { host } = mount(DocumentBody, { source, raw: true })
  expect(host.querySelector('pre')!.textContent).toBe(source)
})

it('keeps the marks in a one-line preview', () => {
  expect(plainChatPreview('- [x] Read\n- [ ] Write')).toBe('[x] Read [ ] Write')
  expect(hasChatWords('- [x] Read')).toBe(true)
})
