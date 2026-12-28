import { expect, it } from 'vitest'
import { headAndItsFiles, sendFilesSaid } from '../src/main/runtime/send-overflow'
import { filesOnScreen } from '../src/renderer/src/lib/files-kept'
import { wordsAndTheirFiles } from '../src/renderer/src/lib/words-and-their-files'
import type { KeptFile } from '../src/shared/runtime-ipc'

const id = (letter: string) => 'res_' + letter.repeat(32)
const kept = (letter: string, title: string) =>
  ({ resourceId: id(letter), title, name: `${title}.md`, role: 'made', label: 'W1.2' }) as KeptFile
const WORDS = 'Here is the plan.\n\nPlease read it.'

it('a message’s files and its long text stand beside its words, not in them', () => {
  const carried =
    `${WORDS} The full text is attached as ${id('a')}: read it with read_document.\n\n` +
    `Read the plan (2).md with read_document using ${id('b')}.\n` +
    `Read stall.png with read_document using ${id('c')}.`
  const screen = filesOnScreen([kept('b', 'The plan')])
  expect(wordsAndTheirFiles(carried, screen)).toEqual({
    text: WORDS,
    files: [
      { name: 'Full text', resource: id('a') },
      kept('b', 'The plan'),
      { name: 'stall.png', resource: id('c') },
    ],
  })
})

it('a file of a sender without a task opens at its path, on every system', () => {
  for (const folder of ['/Users/ana/BroCrew/resources/sent/', 'C:\\Data\\resources\\sent\\']) {
    const slash = folder.at(-1)!
    const at = (name: string) => `${folder}${'0'.repeat(64)}${slash}${name}`
    const carried =
      `${WORDS} The full text is saved at ${at('text.txt')}: read the file.\n\n` +
      `Read the file ${at('plan 1.md')}.`
    expect(wordsAndTheirFiles(carried, null)).toEqual({
      text: WORDS,
      files: [
        { name: 'Full text', path: at('text.txt') },
        { name: 'plan 1.md', path: at('plan 1.md') },
      ],
    })
  }
})

it('the app’s notice of added files keeps its sentence and lists the files', () => {
  const carried =
    `BroBot added files to W1.2 · Costs. Its new inputs: ${id('a')} (a, b (1).md), ` +
    `${id('b')} (c.md). Read one with read_document.`
  expect(wordsAndTheirFiles(carried, null)).toEqual({
    text: 'BroBot added files to W1.2 · Costs.',
    files: [
      { name: 'a, b (1).md', resource: id('a') },
      { name: 'c.md', resource: id('b') },
    ],
  })
})

it('a long text is a row also where the app’s words go on after it', () => {
  const carried =
    `BroBot closed your task W1.2. Reason: ${'y'.repeat(20)} The full text is attached as ` +
    `${id('a')}: read it with read_document. It keeps its outcome; stop work on it.`
  expect(wordsAndTheirFiles(carried, null)).toEqual({
    text: carried,
    files: [{ name: 'Full text', resource: id('a') }],
  })
})

it('a question between agents lists its files, and its words stay', () => {
  const carried =
    `Ada asks you req_1.\n\nWhich colour? The full text is attached as ${id('a')}: read it with ` +
    `read_document.\n\nRead colours.md with read_document using ${id('b')}.\n\n` +
    'Answer with answer_question.'
  expect(wordsAndTheirFiles(carried, null)).toEqual({
    text: carried,
    files: [
      { name: 'Full text', resource: id('a') },
      { name: 'colours.md', resource: id('b') },
    ],
  })
})

it('a long message still names its files in the sender’s own record', () => {
  const head = (_: string, limit: number) => limit
  const files =
    ` The full text is attached as ${id('a')}: read it with read_document.\n\n` +
    `Read plan.md with read_document using ${id('b')}.\nRead the file /tmp/x.png.`
  const record = headAndItsFiles('y'.repeat(2000) + files, head)
  expect(record).toEqual({ text: 'y'.repeat(1280) + files, clipped: true })
  expect(headAndItsFiles('y'.repeat(1300), head)).toEqual({ text: 'y'.repeat(1280), clipped: true })
  expect(headAndItsFiles(WORDS + files, head)).toEqual({ text: WORDS + files })
  const own = `${'y'.repeat(2000)}\n\nRead the report before Monday.`
  expect(headAndItsFiles(own, head)).toEqual({ text: 'y'.repeat(1280), clipped: true })
})

it('shows how many files went when their names do not fit in the sender’s record', () => {
  const head = (_: string, limit: number) => limit
  const attachments = Array.from({ length: 6 }, (_, i) => {
    const name = `${String(i)}${'x'.repeat(120)}.md`
    return { name, path: `/tmp/resources/sent/${'0'.repeat(64)}/${name}` }
  })
  const words = 'y'.repeat(1300)
  const five = sendFilesSaid(attachments.slice(0, 5))
  expect(wordsAndTheirFiles(headAndItsFiles(words + five, head).text, null).files).toHaveLength(5)

  const sent = words + sendFilesSaid(attachments)
  const record = headAndItsFiles(sent, head)
  expect(record).toEqual({ text: `${'y'.repeat(1280)}\n\n6 files attached.`, clipped: true })
  expect(wordsAndTheirFiles(record.text, null).text).toContain('6 files attached.')
  expect(wordsAndTheirFiles(sent, null).files).toHaveLength(6)
})

it('a file the entry shows anyway is not shown twice', () => {
  const brief = kept('a', 'brief.txt')
  const carried = `${WORDS} The full text is attached as ${id('a')}: read it with read_document.`
  expect(wordsAndTheirFiles(carried, null, [brief])).toEqual({ text: WORDS, files: [brief] })
})

it('an agent’s own words stay as they are, whatever they name', () => {
  for (const own of [
    WORDS,
    'Read the file /etc/hosts.',
    `${WORDS}\n\nRead the file /etc/hosts.`,
    `Read plan.md with read_document using ${id('a')}. Then tell me.`,
    'Its inputs: flour (rye). Read one with read_document.',
  ])
    expect(wordsAndTheirFiles(own, null)).toEqual({ text: own, files: [] })
})
