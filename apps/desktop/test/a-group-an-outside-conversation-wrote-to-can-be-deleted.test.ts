import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'

/**
 * Card 886: the person's delete of a group goes ahead whatever was written to its helpers from
 * outside. Whoever asked one of them hears it as for any deleted conversation.
 */
describe('a group an outside conversation wrote to', () => {
  const world = aToolWatchingWorld({
    prefix: 'deleted-writer',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })
  const NOTE = 'A note from outside the group.'

  const read = (id: string) =>
    world.rowsOf(id, 'user_turn').filter(({ event }) => event.text.includes(NOTE)).length
  /** A group with a helper parked mid-turn, and a conversation outside it that writes to it. */
  const aGroupWrittenTo = async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    const helper = given['agent'] as string
    await waitFor(() => world.rowsOf(helper, 'permission_request').length === 1, 'its turn')
    const writer = await world.personOpens('writer')
    const sent = await world.toolsOf(writer).call('message_agent', { agent: helper, text: NOTE })
    expect(sent).toMatchObject({ outcome: 'ok', delivery: 'queued' })
    return { pm, helper, writer }
  }
  /** 'ok', or the words the person is refused with. */
  const whatDeletingSays = (id: string): string => {
    const verdict = world.host.deleteVerdict(id)
    return verdict.ok ? 'ok' : verdict.refusal
  }
  const deletes = async (id: string) =>
    expect(await world.host.deleteConversation(id, ['records'], world.window)).toMatchObject({
      done: true,
    })

  it.each([
    ['had been read', true],
    ['was still waiting', false],
  ])('can be deleted while the writer lives, when its note %s', async (_how, reads) => {
    const { pm, helper, writer } = await aGroupWrittenTo()
    if (reads) await world.unblockUntil(helper, () => read(helper) > 0, 'the note to be read')

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)
    expect(world.store.recordedOne(helper)).toBeNull()
    expect(world.store.recordedOne(writer)).not.toBeNull()
  })

  it.each([
    ['had been read', true],
    ['was still waiting', false],
  ])('can be deleted after the writer is, when its note %s', async (_how, reads) => {
    const { pm, helper, writer } = await aGroupWrittenTo()
    if (reads) await world.unblockUntil(helper, () => read(helper) > 0, 'the note to be read')
    await deletes(writer)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)
    expect(world.store.recordedOne(helper)).toBeNull()
  })

  it('can be deleted with questions from outside open, which end for their asker', async () => {
    const { pm, helper, writer } = await aGroupWrittenTo()
    const called = (id: string): string =>
      (
        world.host as unknown as { whatToCallTheConversation(id: string): string }
      ).whatToCallTheConversation(id)
    const askedOfTheTop = await world.toolsOf(writer).call('ask_question', {
      who_answers: 'an-agent',
      agent: pm,
      question: 'Which size?',
      interrupt: false,
    })
    expect(askedOfTheTop['outcome'], JSON.stringify(askedOfTheTop)).toBe('ok')
    const asked = await world.toolsOf(writer).call('ask_question', {
      who_answers: 'an-agent',
      agent: helper,
      question: 'Which layout?',
      interrupt: false,
    })
    expect(asked['outcome'], JSON.stringify(asked)).toBe('ok')
    const request = () =>
      world.store.routedRequestsOf(writer).find((one) => one.requestId === asked['question'])
    expect(request()).toBeDefined()

    expect(whatDeletingSays(pm)).toBe('ok')
    // What the person reads before deleting: “it” is the conversation they delete; a helper is named.
    const verdict = world.host.deleteVerdict(pm)
    expect(
      verdict.ok ? verdict.ends.filter((line) => line.startsWith('The question')) : [],
    ).toEqual([
      `The question ${called(writer)} asked it ends unanswered.`,
      `The question ${called(writer)} asked ${called(helper)} ends unanswered.`,
    ])
    await deletes(pm)

    const ended = world.rowsOf(writer, 'question_recipient_ended').map(({ event }) => event)
    expect(ended).toHaveLength(2)
    expect(ended).toEqual(
      expect.arrayContaining([
        { type: 'question_recipient_ended', requestId: askedOfTheTop['question'], recipient: pm },
        { type: 'question_recipient_ended', requestId: asked['question'], recipient: helper },
      ]),
    )
  })
})
