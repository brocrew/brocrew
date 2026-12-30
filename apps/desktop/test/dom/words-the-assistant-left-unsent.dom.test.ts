import { expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, watch } from 'vue'
import { useDraftsForPerson } from '../../src/renderer/src/composables/useDraftsForPerson'
import { createDraftBook, draftSlot } from '../../src/renderer/src/lib/drafts'
import type { DRAFT_PRESSES } from '../../src/shared/asked-of-window'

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

it('takes out nothing it wrote before BroCrew was started again, but sends what stands there', async () => {
  const before = window()
  await before.write('read the menu')
  const { drafts, send, press } = window(before.drafts)
  await expect(press('take-out-draft')).resolves.toMatchObject({ done: false })
  expect(drafts.read(HERE)).toBe('read the menu')
  await expect(press('send-draft')).resolves.toEqual({ done: true, says: 'Sent to Market.' })
  expect(send.mock.calls[0]).toContain('read the menu')
  await expect(press('send-draft'), 'nothing stands there').resolves.toMatchObject({ done: false })
  expect(send).toHaveBeenCalledOnce()
})

it('sends what the person wrote there too, and says they changed its words only where they did', async () => {
  const { drafts, send, write, press } = window()
  drafts.write(HERE, 'come at six')
  await write('read the menu')
  await expect(press('send-draft')).resolves.toEqual({ done: true, says: 'Sent to Market.' })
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
