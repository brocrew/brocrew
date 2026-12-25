import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { aServiceWorld } from './helpers/a-service-world'
import { answerOn } from './helpers/call-tool'
import type { RuntimeHost } from './helpers/test-host'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'

const WAITED = 'Water the beds'
const NEW = 'And the pots'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/** A stopped conversation, in a host where what waits is slow to prepare and anything after it is not. */
async function aStoppedConversation(provider: Provider) {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('gardener', 'normal', provider)
  const host = world.aHost()
  const { sessionId: conversation } = await host.createSession(
    { provider, profileId: 'gardener', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
  await host.close(conversation, world.window)
  const prepare = host['prepareTurnBlock'].bind(host)
  let first = true
  host['prepareTurnBlock'] = async (...args) => {
    const answer = await prepare(...args)
    if (first && args[0].id === conversation) {
      first = false
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return answer
  }
  /** Which of the two the provider was handed, in order. */
  const handed = (): string[] =>
    world.sent.flatMap((one) =>
      one.as === 'gardener'
        ? [WAITED, NEW].filter((words) => withoutWhatThisAppAdds(one.words).includes(words))
        : [],
    )
  return { world, host, conversation, handed }
}

/** The start fails once, so the words stay with the conversation. */
async function keptByAFailedStart(
  at: Awaited<ReturnType<typeof aStoppedConversation>>,
  send: (host: RuntimeHost) => Promise<unknown>,
): Promise<void> {
  at.world.failNextResumeFor = 'gardener'
  await send(at.host)
  await expect
    .poll(() => at.world.ledger(at.conversation).filter((row) => row.type === 'message_queued'))
    .toHaveLength(1)
  expect(at.world.failNextResumeFor).toBeNull()
  expect(at.handed()).toEqual([])
}

describe('what waited in a stopped conversation goes before the next message a person writes', () => {
  it.each(['claude', 'codex'] as const)('their own waiting message, on %s', async (provider) => {
    const at = await aStoppedConversation(provider)
    const { world, host, conversation } = at
    await keptByAFailedStart(at, () => host.send(conversation, WAITED, world.window))

    expect(await host.startAndSend(conversation, NEW, world.window)).toHaveProperty('sent')

    await expect.poll(at.handed).toEqual([WAITED, NEW])
    expect(
      world.ledger(conversation).flatMap((row) => (row.type === 'user_turn' ? [row.text] : [])),
    ).toEqual([WAITED, NEW])
  })

  it('a waiting message from another agent', async () => {
    const at = await aStoppedConversation('claude')
    const { world, host, conversation } = at
    world.anAgent('neighbour', 'normal')
    const neighbour = await world.aPersonOpens(host, 'neighbour')
    await keptByAFailedStart(at, () =>
      answerOn(agentToolsFor(host, neighbour), 'message_agent', {
        agent: conversation,
        text: WAITED,
      }),
    )

    expect(await host.startAndSend(conversation, NEW, world.window)).toHaveProperty('sent')

    await expect.poll(at.handed).toEqual([WAITED, NEW])
  })

  it('in a conversation this app started by itself, with nobody watching', async () => {
    const at = await aStoppedConversation('claude')
    const { world, host, conversation } = at
    await keptByAFailedStart(at, () => host.send(conversation, WAITED, world.window))
    await host.resumeSession(conversation, null)

    const answer = await host.startAndSend(conversation, NEW, world.window)

    expect(answer).toMatchObject({ sent: { handover: 'recorded' } })
    await expect.poll(at.handed).toEqual([WAITED, NEW])
  })

  it('a new message that is refused comes back to the person, and what waited still goes', async () => {
    const at = await aStoppedConversation('claude')
    const { world, host, conversation } = at
    await keptByAFailedStart(at, () => host.send(conversation, WAITED, world.window))
    const notes = join(realpathSync(world.folder), 'notes.md')
    writeFileSync(notes, 'notes')

    const answer = await host.startAndSend(conversation, '/usage', world.window, [
      { path: notes, kind: 'file', outsideCwd: false },
    ])

    expect(answer).toMatchObject({
      notSent: { said: 'Commands take no attachments. Remove them.' },
    })
    await expect.poll(at.handed).toEqual([WAITED])
    expect(world.sent.some((one) => one.words.includes('/usage'))).toBe(false)
  })
})
