import { expect, it, vi } from 'vitest'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { deferredRelease } from './helpers/test-timing'

// The link is lost while the server is starting a conversation's program again. The app's start
// fails, but the server goes on and the program runs there, whether it noticed the loss or not.
// The next start puts that program away first: one program on the transcript at a time. On a link
// that goes silent, the app gives up on the start before it learns that the link is lost.
it.each([
  'which the server noticed',
  'which the server never noticed',
  'found lost only after the app gave up on the start',
] as const)(
  'a start cut by a lost link, %s, is put away before the next one',
  async (how) => {
    const givesUpFirst = how === 'found lost only after the app gave up on the start'
    const f = await stoppedWhileOutOfReach(false, givesUpFirst ? { resumeTimeoutMs: 3_000 } : {})
    const starting = deferredRelease()
    const goOn = deferredRelease()
    try {
      f.made.nextLink()
      const resume = f.made.resume.getMockImplementation()!
      f.made.resume.mockImplementationOnce(async (ref, options) => {
        starting.release()
        await goOn.promise
        return resume(ref, options)
      })
      const cut = f.send('Cut.').catch((error: unknown) => error)
      await starting.promise
      if (givesUpFirst) {
        f.made.theLinkGoesSilent()
        await cut
        f.made.loseTheLinkUnnoticed()
      } else {
        if (how === 'which the server noticed') f.made.close()
        else f.made.loseTheLinkUnnoticed()
        await cut
      }
      goOn.release()
      await vi.waitFor(() => expect(f.steps).toContain('program 2 runs'))

      f.made.nextLink()
      await f.send('Again.')
      await vi.waitFor(() => expect(f.steps).toContain('program 3 runs'), { timeout: 5_000 })
      expect(f.steps).toEqual([
        'program 1 runs',
        'program 1 exits',
        'program 2 runs',
        'program 2 exits',
        'program 3 runs',
      ])
    } finally {
      goOn.release()
      await f.done()
    }
  },
  30_000,
)
