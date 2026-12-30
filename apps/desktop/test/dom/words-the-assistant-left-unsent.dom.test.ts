import { expect, it, vi } from 'vitest'
import { useDraftsForPerson } from '../../src/renderer/src/composables/useDraftsForPerson'
import { createDraftBook, draftSlot } from '../../src/renderer/src/lib/drafts'
import type { DRAFT_PRESSES } from '../../src/shared/asked-of-window'

/** What the assistant wrote into a message box goes only where nothing of the person's goes along. */

const HERE = draftSlot('market')
function window(drafts = createDraftBook()) {
  const send = vi.fn(async () => ({ done: true, says: 'Sent to Market.' }))
  const ask = useDraftsForPerson({
    drafts,
    find: async () => ({ sessionId: 'market', name: 'Market' }),
    boxInUse: () => null,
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

it('touches nothing it wrote before BroCrew was started again', async () => {
  const before = window()
  await before.write('read the menu')
  const { drafts, send, press } = window(before.drafts)
  for (const kind of ['take-out-draft', 'send-draft'] as const)
    await expect(press(kind), kind).resolves.toMatchObject({ done: false })
  expect(drafts.read(HERE)).toBe('read the menu')
  expect(send).not.toHaveBeenCalled()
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
