import { AGENT_HOST_ANSWER_LIMIT_MS } from '@brobot2/shared/remote-server'
import { expect, it, vi } from 'vitest'
import { deferredRelease } from './helpers/test-timing'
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


it('sends once when a new server link answers after the cleanup time', async () => {
  const f = await stoppedWhileOutOfReach()
  const asked = deferredRelease()
  const reply = deferredRelease()
  try {
    f.made.nextLink(true)
    f.made.holdStatusReply(() => {
      asked.release()
      return reply.promise
    })
    const followUp = f.send('After the server came back.')
    await asked.promise
    // This fixture allows 400ms to put away the old session.
    await new Promise((resolve) => setTimeout(resolve, 550))
    expect(f.made.resume).not.toHaveBeenCalled()
    expect(f.turns()).toHaveLength(1)
    reply.release()
    expect(await followUp).not.toHaveProperty('kept')
    await vi.waitFor(() => expect(f.turns()).toHaveLength(2))
    expect(f.made.resume).toHaveBeenCalledOnce()
  } finally {
    reply.release()
    await f.done()
  }
}, 30_000)

it('keeps the draft when a new server link never answers within the server limit', async () => {
  const f = await stoppedWhileOutOfReach()
  const asked = deferredRelease()
  const reply = deferredRelease()
  const unavailable = new AbortController()
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
  const deadline = vi
    .spyOn(AbortSignal, 'timeout')
    .mockImplementation((ms) =>
      ms === AGENT_HOST_ANSWER_LIMIT_MS ? unavailable.signal : originalTimeout(ms),
    )
  try {
    f.made.nextLink(true)
    f.made.holdStatusReply(() => {
      asked.release()
      return reply.promise
    })
    const followUp = f.send('Keep this unsent.')
    await asked.promise
    expect(deadline).toHaveBeenCalledWith(AGENT_HOST_ANSWER_LIMIT_MS)
    unavailable.abort(new Error('The server did not answer.'))
    expect(await followUp).toMatchObject({ kept: { why: expect.stringMatching(/can't be reached/) } })
    expect(f.turns()).toHaveLength(1)
    expect(f.made.resume).not.toHaveBeenCalled()
  } finally {
    unavailable.abort()
    deadline.mockRestore()
    reply.release()
    await f.done()
  }
}, 30_000)
