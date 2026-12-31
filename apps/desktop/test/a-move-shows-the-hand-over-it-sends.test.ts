import { beforeEach, describe, expect, it } from 'vitest'
import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AServiceWorld } from './helpers/a-service-world'
import type { RuntimeHost } from './helpers/test-host'
import { aMoveRequestFixture, throughMoveTool } from './helpers/move-request-world'

describe('a move shows the hand-over it sends', () => {
  const move = aMoveRequestFixture()
  let world: AServiceWorld
  let host: RuntimeHost
  let source: string
  let target: string

  beforeEach(() => {
    const fixture = move()
    world = fixture.world
    host = fixture.host
    source = fixture.source
    target = fixture.target
  })

  const targetWords = () => move().targetWords()
  const throughFinalTool = (args: Record<string, unknown>) => throughMoveTool(host, source, args)

  it('the Move Ask receipt returns the recorded files and keeps the hand-over inline', async () => {
    const question = 'Check the notes that this conversation has already collected.'
    const file = join(realpathSync(world.folder), 'fictional-notes.md')
    writeFileSync(file, 'Fictional notes.')
    const answered = await throughFinalTool({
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

  it('refuses a hand-over too long to show in full or an excerpt that changes the person’s words', async () => {
    const shape = { who_answers: 'a-person', move_to: target }
    const tooLong = await throughFinalTool({ ...shape, question: 'Q'.repeat(2_001) })
    expect(tooLong.structured).toMatchObject({ outcome: 'refused', rail: 'malformed-request' })
    const wrongQuote = await throughFinalTool({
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
    const chosen = join(realpathSync(world.folder), 'figures.md')
    const originalAttachment = join(realpathSync(world.folder), 'unrelated.md')
    writeFileSync(chosen, 'Numbers for the review.')
    writeFileSync(originalAttachment, 'Another request.')
    source = await world.aPersonOpens(host, 'source')
    await host.send(
      source,
      'Keep the planning here.\nCheck these\nfigures (draft).',
      world.window,
      [{ path: originalAttachment, kind: 'file', outsideCwd: false }],
    )
    const question = 'Please check the attached figures. The totals are still open.'
    const offered = await throughFinalTool({
      question,
      who_answers: 'a-person',
      move_to: target,
      move_excerpt: 'Check these figures (draft).',
      resources: [chosen],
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
    const result = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(result.outcome).toBe('moved')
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
  })
})
