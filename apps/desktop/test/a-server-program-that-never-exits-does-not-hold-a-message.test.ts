import { expect, it } from 'vitest'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'

// The server is back and answers, but the program it ran for the conversation never says it has
// exited after it is closed (a wedged agent host, a child that outlives its kill). A person's
// message is still answered, and nothing starts onto the transcript.
it('a message waits only a bounded time for a server program that never confirms its exit', async () => {
  const f = await stoppedWhileOutOfReach(true)
  try {
    f.exits[0]!.confirm = () => {}
    f.made.nextLink()
    const answered = f.send('After.').then(
      (answer) => answer,
      (error: unknown) => ({ refused: String(error) }),
    )
    const outcome = await Promise.race([
      answered,
      new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), 3_000)),
    ])
    expect(outcome).not.toBe('still waiting')
    expect(f.made.resume).not.toHaveBeenCalled()
  } finally {
    await f.done()
  }
}, 30_000)
