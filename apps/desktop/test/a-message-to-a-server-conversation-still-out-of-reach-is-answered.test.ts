import { expect, it, vi } from 'vitest'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'

// A person writes to a conversation the app stopped while its server could not be reached, and
// the server is still out of reach: the words are kept, nothing starts, and the reason given is
// the server, not a put-away that only the server could finish. Once the server is back, the
// next message goes in.
it('a message to a conversation stopped while out of reach says its server cannot be reached', async () => {
  const f = await stoppedWhileOutOfReach()
  try {
    const answer = await f.send('While it is away.')
    expect(answer).toMatchObject({ kept: { why: expect.stringMatching(/can't be reached/) } })
    expect(f.made.resume).not.toHaveBeenCalled()

    f.made.nextLink()
    await f.send('Back.')
    await vi.waitFor(() => expect(f.turns().length).toBeGreaterThanOrEqual(2), { timeout: 3_000 })
    expect(f.steps).toEqual(['program 1 runs', 'program 1 exits', 'program 2 runs'])
  } finally {
    await f.done()
  }
}, 30_000)
