import { describe, expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aWakeUpWorld } from './lib/wake-up-world'
import { settle, waitFor } from './scheduled-jobs-provider-fixture'

describe('a cancelled schedule is heard by the conversations that relied on it', () => {
  const world = aWakeUpWorld()

  const tool = (conversation: string, name: string) =>
    agentToolsFor(world.host, conversation).tools.find((one) => one.name === name)!
  async function scheduled(maker: string, to: string): Promise<string> {
    const answer = await tool(maker, 'schedule_work').call({
      kind: 'reminder',
      to,
      every_hours: 2,
      title: 'Team check',
      text: 'Ask how the team is doing.',
    })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return (answer.structured as { id: string }).id
  }
  const byAPerson = (id: string, reason?: string) =>
    executeRuntimeCommand(world.host, world.window, {
      kind: 'cancelScheduledWork',
      id,
      ...(reason === undefined ? {} : { reason }),
    })
  const heard = (conversation: string): string[] =>
    world
      .ledger(conversation)
      .flatMap((event) =>
        event.type === 'message_queued' && event.appNotice === 'a-schedule-that-was-cancelled'
          ? [event.text]
          : [],
      )
  const turns = (conversation: string) =>
    world.ledger(conversation).filter((event) => event.type === 'turn').length

  it('tells its maker and the one it was for, with the reason, with their next input', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)
    await world.host.setApprovalMode(other, 'auto', world.window)
    const before = [turns(maker), turns(other)]

    expect(await byAPerson(id, '  We talk every day now.  ')).toBe(true)
    await settle()

    expect(heard(maker)).toEqual([
      expect.stringMatching(
        /^A person cancelled your reminder “Team check” for .+ \(every 2 hours\)\. Reason: We talk every day now\.$/,
      ),
    ])
    expect(heard(other)).toEqual([
      expect.stringMatching(
        /^A person cancelled the reminder “Team check” that .+ made for you \(every 2 hours\)\. Reason: We talk every day now\.$/,
      ),
    ])
    // It waits for the next input and starts no turn of its own.
    expect([turns(maker), turns(other)]).toEqual(before)
    await world.host.send(other, 'Anything new?', world.window)
    await waitFor(() => turns(other) > before[1]!, 'the next turn to end')
    const next = world
      .ledger(other)
      .find((event) => event.type === 'user_turn' && event.text.startsWith('Anything new?'))
    expect(next?.type === 'user_turn' ? next.sent : undefined).toContain(heard(other)[0])
  })

  it('says no reason was given, once, for a reminder to its own maker', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'this-conversation')

    expect(await byAPerson(id)).toBe(true)
    await settle()

    expect(heard(maker)).toEqual([
      'A person cancelled your reminder “Team check” (every 2 hours). Reason: no reason given.',
    ])
    expect(await byAPerson(id)).toBe(false)
    await settle()
    expect(heard(maker)).toHaveLength(1)
  })

  it('tells the one it was for when its maker cancels it, and tells the maker nothing', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)

    await tool(maker, 'cancel_schedule').call({ id })
    await settle()

    expect(heard(maker)).toEqual([])
    expect(heard(other)).toEqual([
      expect.stringMatching(
        /^.+ cancelled the reminder “Team check” that it made for you \(every 2 hours\)\. Reason: no reason given\.$/,
      ),
    ])
  })

  it('says nothing to a conversation that cancels its own reminder', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'this-conversation')

    await tool(maker, 'cancel_schedule').call({ id })
    await settle()

    expect(heard(maker)).toEqual([])
  })
})
