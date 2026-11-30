import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { archivedConversationsIn } from '../src/main/archived-file'
import type { AppDatabase } from '../src/main/db/connection'
import { acceptedGive, aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { callAs } from './helpers/call-tool'
import { ORIGINAL, offerMoveRequest } from './helpers/move-request-world'
import { aRulesWorld } from './helpers/rules-world'
import { recordForwardedQuestion } from './lib/forwarded-question-fixture'
import { settleFixtureTurns } from './lib/host-fixture'

/**
 * Card 327: an awaited command whose later row fails keeps none of its rows, says it did not
 * happen, and the same call made again does it once. Each failure is a real SQLite one.
 */

const FULL = 'database or disk is full'

/** Fails every events insert the condition matches; answers how to lift it. */
function aFullDiskWhen(db: AppDatabase, when: string): () => void {
  db.exec(`CREATE TRIGGER fictional_full_partway BEFORE INSERT ON events
    WHEN ${when} BEGIN SELECT RAISE(ABORT, '${FULL}'); END`)
  return () => void db.exec('DROP TRIGGER fictional_full_partway')
}

const settle = () => settleFixtureTurns(4, 25)

describe('a write that fails partway, in a conversation’s work', () => {
  let world: AServiceWorld
  afterEach(async () => world.cleanUp())

  const count = (conversation: string, type: string) =>
    world.ledger(conversation).filter((event) => event.type === type).length
  const sentTo = (profile: string, from: number) =>
    world.sent.slice(from).filter((one) => one.as === profile)

  it('a reply keeps no file and tells its giver nothing, and then replies exactly once', async () => {
    world = aServiceWorld()
    world.anAgent('giver', 'normal')
    world.anAgent('helper', 'normal')
    const host = world.aHost()
    const giver = await world.aPersonOpens(host, 'giver')
    const given = acceptedGive(await world.gives(host, giver, 'helper'))
    const helper = given.owner
    host.claimSession(helper, world.window)
    const asked = await callAs(host, helper, 'ask_question', {
      piece: given.label,
      question: 'Which fictional floor?',
      who_answers: 'the-parent',
    })
    // The giver passed the question on, so the reply also ends that copy, in the giver's ledger.
    recordForwardedQuestion(world.store, () => world.clock++, {
      asker: helper,
      original: String(asked['question']),
      forwarder: giver,
      to: 'a-person',
    })
    await settle()
    const file = join(world.store.recordedOne(helper)!.cwd, 'findings.md')
    writeFileSync(file, '# Fictional findings\n')
    const kept = () => world.store.resourcesOf(given.piece).length
    const keptBefore = kept()
    const giverBefore = world.ledger(giver).length
    const shownBefore = world.window.messages.length
    const sentBefore = world.sent.length
    // The reply's own row goes in first; the row in the giver's ledger fails.
    const lift = aFullDiskWhen(world.db, `NEW.session_id = '${giver}'`)
    const reply = () =>
      callAs(host, helper, 'reply_to_parent', {
        piece: given.label,
        outcome: 'done',
        summary: 'The fictional schema is migrated.',
        resources: [file],
      })

    await expect(reply()).rejects.toThrow(FULL)
    await settle()
    expect(count(helper, 'work_replied')).toBe(0)
    expect(kept()).toBe(keptBefore)
    expect(world.ledger(giver)).toHaveLength(giverBefore)
    expect(
      world.window.messages.slice(shownBefore).filter((m) => m.event.type === 'work_replied'),
    ).toEqual([])
    expect(sentTo('giver', sentBefore)).toEqual([])

    lift()
    expect(await reply()).toMatchObject({ outcome: 'ok' })
    await settle()
    expect(count(helper, 'work_replied')).toBe(1)
    expect(kept()).toBe(keptBefore + 1)
  })

  it.each(['running', 'stopped'])(
    'a Move to a %s conversation moves nothing, and then moves the words exactly once',
    async (how) => {
      world = aServiceWorld()
      world.anAgent('source', 'normal')
      world.anAgent('target', 'normal')
      const host = world.aHost({ archived: archivedConversationsIn(world.db) })
      const source = await world.aPersonOpens(host, 'source')
      const target = await world.aPersonOpens(host, 'target')
      await host.send(source, ORIGINAL, world.window)
      const requestId = await offerMoveRequest(host, source, target)
      if (how === 'stopped') await host.close(target, world.window)
      await settle()
      const targetBefore = world.ledger(target).length
      const sentBefore = world.sent.length
      // The target's rows go in first; the decision on the source's card fails.
      const lift = aFullDiskWhen(
        world.db,
        `NEW.session_id = '${source}' AND NEW.type = 'user_decision'`,
      )
      const press = () =>
        host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window)

      expect(await press()).toEqual({
        outcome: 'refused',
        reason: 'The move could not be recorded. Nothing was moved.',
      })
      await settle()
      expect(world.ledger(target)).toHaveLength(targetBefore)
      expect(world.store.messagesWaitingIn(target)).toEqual([])
      expect(sentTo('target', sentBefore)).toEqual([])
      expect(world.store.theDecisionOn(source, requestId)?.movedTo ?? null).toBeNull()

      lift()
      expect(await press()).toMatchObject({ outcome: 'moved' })
      await settle()
      expect(count(target, 'message_queued')).toBe(1)
      if (how === 'running') {
        expect(
          sentTo('target', sentBefore).filter((one) => one.words.includes(ORIGINAL)),
        ).toHaveLength(1)
      }
    },
  )

  it('current rules for a stopped conversation are refused, and then written once', async () => {
    world = aServiceWorld()
    world.anAgent('source', 'normal')
    const host = world.aHost()
    const source = await world.aPersonOpens(host, 'source')
    await host.send(source, ORIGINAL, world.window)
    await settle()
    await host.close(source, world.window)
    await settle()
    const lift = aFullDiskWhen(world.db, `NEW.type = 'current_rules_set'`)
    const write = () =>
      host.setCurrentRulesForAPerson({ conversation: source, text: 'A fictional rule.' })

    await expect(write()).rejects.toThrow('Could not record the current rules.')
    expect(count(source, 'current_rules_set')).toBe(0)

    lift()
    expect(await write()).toMatchObject({ ok: true })
    expect(count(source, 'current_rules_set')).toBe(1)
  })
})

describe('a write that fails partway, in an approval of standing rules', () => {
  const rules = aRulesWorld('a-rules-approval-partway')

  it('ends neither waiting request and writes no rules, and then does both once', async () => {
    const first = await rules.opens('fictional-asker-one')
    const second = await rules.opens('fictional-asker-two')
    await rules.opens('fictional-subject')
    const proposal = (text: string) => ({
      about: 'fictional-subject',
      text,
      why: 'A fictional reason.',
      expectedVersion: 0,
    })
    const approved = rules.proposes(first, proposal('Fictional rule A.'))
    rules.proposes(second, proposal('Fictional rule B.'))
    const endingRows = () =>
      (
        rules.db
          .prepare(`SELECT count(*) AS n FROM events WHERE type = 'instruction_settled'`)
          .get() as { n: number }
      ).n
    const subject = () => rules.host.agentInstructions('fictional-subject')
    const shownBefore = rules.window.messages.length
    // The approval's own ending goes in; the ending of the request it supersedes fails.
    const lift = aFullDiskWhen(
      rules.db,
      `NEW.type = 'instruction_settled'
        AND (SELECT count(*) FROM events WHERE type = 'instruction_settled') >= 1`,
    )
    const press = () => rules.host.decideInstruction(approved, true, rules.window)

    await expect(press()).rejects.toThrow(FULL)
    expect(endingRows()).toBe(0)
    expect(subject().own.versions).toEqual([])
    expect(subject().waiting).toHaveLength(2)
    expect(
      rules.window.messages
        .slice(shownBefore)
        .filter((m) => m.event.type === 'instruction_settled'),
    ).toEqual([])

    lift()
    expect(await press()).toMatchObject({ outcome: 'taken' })
    expect(endingRows()).toBe(2)
    expect(subject().own.versions).toHaveLength(1)
    expect(subject().waiting).toEqual([])
  })
})
