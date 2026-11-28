import { expect, it } from 'vitest'
import { createDraftBook, draftKey } from '../src/renderer/src/lib/drafts'

function pendingSend(): { send: () => Promise<boolean>; reply: (accepted: boolean) => void } {
  let reply!: (accepted: boolean) => void
  const answer = new Promise<boolean>((resolve) => {
    reply = resolve
  })
  return { send: () => answer, reply }
}

it('a second queued message pressed while the first is still on its way is sent too', async () => {
  const book = createDraftBook()
  const key = draftKey('fictional-c')
  book.write(key, 'First queued message')
  const first = pendingSend()
  const firstSending = book.send(key, first.send, true)
  book.write(key, 'Second queued message')
  let secondTried = false
  const secondSending = book.send(
    key,
    async () => {
      secondTried = true
      return true
    },
    true,
  )
  first.reply(true)
  await firstSending
  await secondSending
  expect(secondTried).toBe(true)
})
