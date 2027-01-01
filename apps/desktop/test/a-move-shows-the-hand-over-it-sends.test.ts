import { describe, expect, it } from 'vitest'
import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { aMoveRequestFixture, throughMoveTool } from './helpers/move-request-world'
import { deferredRelease } from './helpers/test-timing'

describe('a move shows the hand-over it sends', () => {
  const move = aMoveRequestFixture()

  it('the Move Ask receipt returns the recorded files and keeps the hand-over inline', async () => {
    const { world, host, source, target, targetWords } = move()
    const question =
      'Check the notes that this conversation has already collected.' +
      ' Keep each detail.'.repeat(120)
    const file = join(realpathSync(world.folder), 'fictional-notes.md')
    writeFileSync(file, 'Fictional notes.')
    const answered = await throughMoveTool(host, source, {
      question,
      who_answers: 'a-person',
      move_to: target,
      resources: [file],
    })
    expect(answered.structured).toMatchObject({
      outcome: 'ok',
      went_to: 'a-person',
      attachments: [{ name: 'fictional-notes.md', resource: expect.any(String) }],
    })
    const { question: id, attachments } = answered.structured as {
      question: string
      attachments: [{ resource: string }]
    }
    expect(world.store.questionsRaisedIn(source).get(id)?.files).toEqual(attachments)
    expect(world.store.theDecisionOn(source, id)).toBeNull()
    expect(world.store.questionsRaisedIn(source).get(id)?.prompt).toBe(question)
    expect(targetWords()).toHaveLength(0)
  })

  it('lists the whole message attachment once and passes that same path on', async () => {
    const { world, host, target, targetWords } = move()
    const source = await world.aPersonOpens(host, 'source')
    const path = join(realpathSync(world.folder), 'layout.md')
    writeFileSync(path, 'Fictional layout.')
    await host.send(source, 'Check the layout.', world.window, [
      { path, kind: 'file', outsideCwd: false },
    ])
    const offered = await throughMoveTool(host, source, {
      question: 'Please check the layout.',
      who_answers: 'a-person',
      move_to: target,
      resources: [path, path],
    })
    expect(offered.structured).toMatchObject({ outcome: 'ok' })
    const { question: requestId } = offered.structured as { question: string }
    const card = world.store.questionsRaisedIn(source).get(requestId)
    expect(card?.move?.handover?.originalFiles).toEqual([{ path }])
    expect(card?.files).toEqual([])
    expect(
      await host.decideMoveRequest(
        { sessionId: source, requestId, decision: 'move' },
        world.window,
      ),
    ).toMatchObject({ outcome: 'moved' })
    await expect.poll(targetWords).toHaveLength(1)
    expect(targetWords()[0]).toMatchObject({
      attachments: [{ path }],
      movedFrom: { personRequest: { text: 'Check the layout.', files: [] } },
    })
  })

  it('refuses an excerpt that changes the person’s words', async () => {
    const { world, host, source, target, targetWords } = move()
    const shape = { who_answers: 'a-person', move_to: target }
    const wrongQuote = await throughMoveTool(host, source, {
      ...shape,
      question: 'Review the release notes.',
      move_excerpt: 'Please rewrite the fictional release notes.',
    })
    expect(wrongQuote.structured).toMatchObject({
      outcome: 'refused',
      rail: 'move-excerpt-not-in-source',
    })
    expect(world.store.questionsRaisedIn(source).size).toBe(0)
    expect(targetWords()).toHaveLength(0)
  })

  it('moves the displayed hand-over, exact passage and only the selected files', async () => {
    const { world, host, target, targetWords } = move()
    world.anAgent('next', 'normal')
    const next = await world.aPersonOpens(host, 'next')
    const chosen = join(realpathSync(world.folder), 'figures.md')
    const originalAttachment = join(realpathSync(world.folder), 'unrelated.md')
    writeFileSync(chosen, 'Numbers for the review.')
    writeFileSync(originalAttachment, 'Another request.')
    const source = await world.aPersonOpens(host, 'source')
    await host.send(
      source,
      'Keep the planning here.\nCheck these\nfigures (draft).',
      world.window,
      [{ path: originalAttachment, kind: 'file', outsideCwd: false }],
    )
    const question = 'Please check the attached figures. '.repeat(60) + 'The totals are still open.'
    const offered = await throughMoveTool(host, source, {
      question,
      who_answers: 'a-person',
      move_to: target,
      move_excerpt: 'Check these figures (draft).',
      resources: [chosen, chosen],
    })
    expect(offered.structured).toMatchObject({ outcome: 'ok' })
    const { question: requestId } = offered.structured as { question: string }
    const recorded = world
      .ledger(source)
      .find((event) => event.type === 'question_asked' && event.requestId === requestId)
    if (recorded?.type !== 'question_asked') throw new Error('No recorded move offer')
    // Legacy readers require the original turn binding alongside the destination.
    expect(recorded.move).not.toHaveProperty('sourceTurnId')
    expect(recorded.move).not.toHaveProperty('sourceOrdinal')
    expect(recorded.move).toEqual([
      {
        destination: target,
        destinationName: expect.any(String),
        sourceTurnId: expect.any(String),
        excerpt: 'Check these\nfigures (draft).',
      },
    ])
    const card = world.store.questionsRaisedIn(source).get(requestId)
    expect(card?.prompt).toBe(question)
    expect(card?.files).toEqual([{ name: 'figures.md', resource: expect.any(String) }])
    await host.pause('pause', world.window)
    const result = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(result.outcome).toBe('moved')
    expect(targetWords()).toHaveLength(0)
    const settled = deferredRelease()
    world.turnsWait = settled.promise
    try {
      await host.pause('resume', world.window)
      await expect.poll(targetWords).toHaveLength(1)
      const [turn] = targetWords()
      expect(turn).toMatchObject({
        type: 'user_turn',
        attribution: 'app_authored',
        relayedFrom: source,
      })
      if (turn?.type !== 'user_turn') throw new Error('No moved hand-over')
      expect(turn.text).toContain(
        `${question}\n\nThe person’s own words:\n\n> Check these\n> figures (draft).`,
      )
      expect(turn.text).toContain('Read figures.md with read_document')
      expect(turn.text).not.toContain('Keep the planning here.')
      expect(turn.attachments ?? []).toHaveLength(0)
      expect(world.store.theDecisionOn(source, requestId)?.movedTo?.sessionId).toBe(target)
      const took = await host.takeOnWork(
        {
          title: 'Check the totals',
          brief: 'Review the supplied figures.',
          definition_of_done: 'The totals are checked.',
        },
        { ownerId: agentCallerId(target) },
      )
      expect(took).toMatchObject({ ok: true })

      const onward = {
        question: 'Please continue checking the figures.',
        who_answers: 'a-person',
        move_to: next,
      }
      for (const move_excerpt of ['Keep the planning here.', 'The totals are still open.']) {
        const refused = await throughMoveTool(host, target, { ...onward, move_excerpt })
        expect(refused.structured).toMatchObject({
          outcome: 'refused',
          rail: 'move-excerpt-not-in-source',
        })
      }
      const second = await throughMoveTool(host, target, { ...onward, resources: [chosen] })
      expect(second.structured).toMatchObject({ outcome: 'ok' })
      const { question: onwardId } = second.structured as { question: string }
      const onwardCard = world.store.questionsRaisedIn(target).get(onwardId)
      expect(onwardCard?.files).toEqual(card?.files)
      expect(onwardCard?.move?.handover?.wholePassage).toBe('Check these\nfigures (draft).')
      expect(
        await host.decideMoveRequest(
          { sessionId: target, requestId: onwardId, decision: 'move' },
          world.window,
        ),
      ).toMatchObject({ outcome: 'moved' })
      const received = () => world.ledger(next).find((event) => event.type === 'user_turn')
      await expect.poll(received).toBeDefined()
      const forwarded = received()
      if (forwarded?.type !== 'user_turn') throw new Error('No onward hand-over')
      expect(forwarded.text).toContain(
        'Please continue checking the figures.\n\nThe person’s own words:\n\n> Check these\n> figures (draft).',
      )
      expect(forwarded.text.match(/Read figures\.md with read_document/g)).toHaveLength(1)
      expect(forwarded.text).not.toContain('Keep the planning here.')
      expect(forwarded.text).not.toContain('The totals are still open.')
      expect(forwarded.text).not.toContain('unrelated.md')
    } finally {
      settled.release()
      world.turnsWait = null
    }
  })
})
