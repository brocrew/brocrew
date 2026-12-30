import { expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, watch } from 'vue'
import { useDraftsForPerson } from '../../src/renderer/src/composables/useDraftsForPerson'
import { createDraftBook, draftSlot, type DraftBook } from '../../src/renderer/src/lib/drafts'
import { draftsToSave, restoreDrafts } from '../../src/renderer/src/lib/kept-drafts'
import type { DRAFT_PRESSES } from '../../src/shared/asked-of-window'
import type { SavedDrafts } from '../../src/shared/saved-drafts'

/** Words stand in a message box until the person has them sent: what stands there then goes, all of it. */

const HERE = draftSlot('market')
function window(drafts = createDraftBook(), box: HTMLTextAreaElement | null = null) {
  const send = vi.fn(async () => ({ done: true, says: 'Sent to Market.' }))
  const ask = useDraftsForPerson({
    drafts,
    find: async () => ({ sessionId: 'market', name: 'Market' }),
    boxInUse: () => box,
    show: async () => null,
    send,
  })
  return {
    drafts,
    send,
    write: (words: string) => ask({ kind: 'draft', target: 'W1', words, by: 'desk' }),
    press: (kind: (typeof DRAFT_PRESSES)[number]) => ask({ kind, target: 'W1', by: 'desk' }),
  }
}

it('leaves the sending to the person where a file stands there too', async () => {
  const { drafts, send, write, press } = window()
  await write('read the menu')
  drafts.paths.write(HERE, [{ path: '/fictional/menu.md', name: 'menu.md' } as never])
  await expect(press('send-draft')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('a file or a recording'),
  })
  expect(send).not.toHaveBeenCalled()
  expect(drafts.read(HERE)).toBe('read the menu')
})

/** The window once BroCrew has been quit and opened again: only what the drafts keep is there. */
function reopened({ drafts }: { drafts: DraftBook }) {
  const kept = JSON.parse(JSON.stringify(draftsToSave(drafts))) as SavedDrafts
  const book = createDraftBook()
  const again = window(book)
  restoreDrafts(book, kept)
  return again
}

it('takes out after a quit what it wrote before it, and nothing of the person’s beside it', async () => {
  const before = window()
  before.drafts.write(HERE, 'come at six')
  await before.write('read the menu')
  const { drafts, press } = reopened(before)
  expect(drafts.read(HERE)).toBe('come at six\n\nread the menu')
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(drafts.read(HERE)).toBe('come at six')
  await expect(press('take-out-draft'), 'it knows that it is out').resolves.toMatchObject({
    done: false,
  })
  expect(drafts.read(HERE)).toBe('come at six')
})

it.each(['before the quit', 'after it'])(
  'leaves its words alone where the person changed them %s, and says so',
  async (when) => {
    const changed = 'read the menu twice'
    const before = window()
    await before.write('read the menu')
    if (when === 'before the quit') before.drafts.write(HERE, changed)
    const { drafts, press } = reopened(before)
    drafts.write(HERE, changed)
    await expect(press('take-out-draft')).resolves.toEqual({
      done: false,
      says: 'The person changed it, so it still stands in the message box of Market.',
    })
    expect(drafts.read(HERE)).toBe(changed)
    await expect(press('send-draft')).resolves.toEqual({
      done: true,
      says: `Sent to Market. The person had changed it to: “${changed}”`,
    })
  },
)

it.each([
  ['an empty box', ''],
  ['the person’s own words', 'come at six'],
])('brings back into %s after a quit what it took out before it', async (_where, theirs) => {
  const before = window()
  before.drafts.write(HERE, theirs)
  await before.write('read the menu')
  await before.press('take-out-draft')
  const { drafts, press } = reopened(before)
  expect(drafts.read(HERE)).toBe(theirs)
  await expect(press('bring-back-draft')).resolves.toMatchObject({ done: true })
  expect(drafts.read(HERE)).toBe(theirs === '' ? 'read the menu' : `${theirs}\n\nread the menu`)

  const later = reopened({ drafts })
  await expect(later.press('bring-back-draft'), 'it stands there').resolves.toMatchObject({
    done: false,
  })
  await expect(later.press('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(later.drafts.read(HERE)).toBe(theirs)
})

it('takes the same words for the person’s own once they emptied the box after a quit', async () => {
  const before = window()
  await before.write('read the menu')
  const { drafts, press } = reopened(before)
  drafts.write(HERE, '')
  drafts.write(HERE, 'read the menu')
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: false })
  expect(drafts.read(HERE)).toBe('read the menu')
})

it('says that nothing stands there where an older version of the app emptied the box meanwhile', async () => {
  const before = window()
  await before.write('read the menu')
  const kept = draftsToSave(before.drafts)
  const drafts = createDraftBook()
  const { write, press } = window(drafts)
  // That version leaves alone what it doesn't know of.
  restoreDrafts(drafts, { drafts: kept.drafts.filter(({ slot }) => slot !== HERE) })
  await expect(press('take-out-draft')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('Nothing you wrote'),
  })
  await write('read the prices')
  expect(drafts.read(HERE)).toBe('read the prices')
})

it('sends after a quit what stands there, once', async () => {
  const before = window()
  await before.write('read the menu')
  const { send, press } = reopened(before)
  await expect(press('send-draft')).resolves.toEqual({ done: true, says: 'Sent to Market.' })
  expect(send.mock.calls[0]).toContain('read the menu')
  await expect(press('send-draft'), 'nothing stands there').resolves.toMatchObject({ done: false })
  expect(send).toHaveBeenCalledOnce()
})

it('says which words of the person’s went too, and that they changed its own only where they did', async () => {
  const { drafts, send, write, press } = window()
  drafts.write(HERE, 'come at six')
  await write('read the menu')
  await expect(press('send-draft')).resolves.toEqual({
    done: true,
    says: 'Sent to Market. The person’s own words go with it: “come at six”',
  })
  expect(send.mock.lastCall).toContain('come at six\n\nread the menu')
  expect(drafts.read(HERE)).toBe('')

  drafts.write(HERE, 'come at six')
  await write('read the menu')
  const changed = 'come at six\n\nread the menu twice'
  drafts.write(HERE, changed)
  await expect(press('send-draft')).resolves.toEqual({
    done: true,
    says: `Sent to Market. The person had changed it to: “${changed}”`,
  })
})

it('says what went where it wrote none of it', async () => {
  const { drafts, send, press } = window()
  drafts.write(HERE, 'come at six')
  await expect(press('send-draft')).resolves.toEqual({
    done: true,
    says: 'Sent to Market. This stood there: “come at six”',
  })
  expect(send.mock.lastCall).toContain('come at six')
})

it('takes out its own paragraph and no other that only holds its words', async () => {
  const { drafts, write, press } = window()
  drafts.write(HERE, 'I read the menu twice')
  await write('read the menu')
  drafts.write(HERE, `${drafts.read(HERE)}\n\nand then the prices`)
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(drafts.read(HERE)).toBe('I read the menu twice\n\nand then the prices')
})

it('says only that it was sent where its own words went as they were', async () => {
  const { send, write, press } = window()
  await write('make it Thursday')
  await write('make it Friday')
  await expect(press('send-draft')).resolves.toEqual({ done: true, says: 'Sent to Market.' })
  expect(send).toHaveBeenCalledExactlyOnceWith(
    { sessionId: 'market', name: 'Market' },
    'make it Friday',
    'desk',
  )
})

/** The person writes in that box. It shows the draft, as the page's does. */
function writing() {
  const drafts = createDraftBook()
  const box = document.createElement('textarea')
  document.body.append(box)
  const stop = watch(
    () => drafts.read(HERE),
    (words) => (box.value = words),
    { flush: 'post' },
  )
  onTestFinished(() => {
    stop()
    box.remove()
  })
  return {
    ...window(drafts, box),
    box,
    async holds(words: string, caret = words.length) {
      drafts.write(HERE, words)
      await nextTick()
      box.setSelectionRange(caret, caret)
    },
  }
}

it('still knows its words after they could not be sent', async () => {
  const { drafts, send, write, press } = window()
  await write('read the menu')
  const refused = { done: false, says: 'Not now.' }
  send.mockResolvedValueOnce(refused)
  await expect(press('send-draft')).resolves.toEqual(refused)
  expect(drafts.read(HERE)).toBe('read the menu')
  send.mockResolvedValueOnce(refused)
  await expect(press('send-draft')).resolves.toEqual(refused)
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(drafts.read(HERE)).toBe('')
})

it('answers also while the person’s own message is on its way from that box', async () => {
  const { drafts, box, holds, write } = writing()
  await holds('my own')
  let taken!: (went: boolean) => void
  const sent = drafts.send(HERE, () => new Promise((done) => (taken = done)))
  await expect(write('read the menu')).resolves.toMatchObject({ done: true })
  taken(true)
  await sent
  await nextTick()
  expect(box.value).toBe('read the menu')
})

it.each([
  { caret: 'at the end', at: 0, stands: 'and the prices'.length },
  { caret: 'in the midst', at: 'the prices'.length, stands: 'and '.length },
])('keeps the caret $caret of their words when its own above them go', async ({ at, stands }) => {
  const { box, holds, write, press } = writing()
  const both = 'read the menu\n\nand the prices'
  await write('read the menu')
  await holds(both, both.length - at)
  await write('read the whole menu, please, from its first page to its last')
  expect(box.value).toMatch(/^and the prices\n\nread the whole menu/)
  expect(box.selectionStart).toBe(stands)

  await press('take-out-draft')
  await write('read the menu')
  await holds(both, both.length - at)
  await press('take-out-draft')
  expect(box.value).toBe('and the prices')
  expect(box.selectionStart).toBe(stands)
})

it('sends once a letter that is being put together there is written', async () => {
  const { drafts, box, send, write, press } = writing()
  await write('meet at the caf')
  // Until then the box keeps it to itself.
  box.dispatchEvent(new CompositionEvent('compositionstart'))
  box.value = 'meet at the caf´'
  const pressed = press('send-draft')
  await nextTick()
  await nextTick()
  expect(send).not.toHaveBeenCalled()
  box.value = 'meet at the café'
  drafts.write(HERE, box.value)
  box.dispatchEvent(new CompositionEvent('compositionend'))
  await expect(pressed).resolves.toMatchObject({ done: true })
  expect(send.mock.calls[0]).toContain('meet at the café')
  expect(drafts.read(HERE)).toBe('')
})

it('waits for nothing where the box only shows its line ends another way', async () => {
  const { box, write, press } = writing()
  await write('one\r\ntwo')
  expect(box.value).toBe('one\ntwo')
  await expect(write('three\r\nfour')).resolves.toMatchObject({ done: true })
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(box.value).toBe('')
})
