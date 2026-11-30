import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'

/**
 * W1, 30 Nov: work tied to a conversation outside a group still refuses its delete, and the refusal
 * names which work that is.
 */
describe('a delete refused for work tied outside the group', () => {
  const world = aToolWatchingWorld({
    prefix: 'named-outside-work',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })

  const aGroupAndAnOutsider = async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    const helper = given['agent'] as string
    await waitFor(() => world.rowsOf(helper, 'permission_request').length === 1, 'its turn')
    const outsider = await world.personOpens('writer')
    const called = (id: string): string =>
      (
        world.host as unknown as { whatToCallTheConversation(id: string): string }
      ).whatToCallTheConversation(id)
    const rootOf = (id: string): string =>
      (
        world.db
          .prepare('SELECT id FROM work WHERE owner_session_id = ? AND parent_id IS NULL')
          .get(id) as { id: string }
      ).id
    /** A piece below `parent`, as the records keep one. */
    const aPiece = (
      id: string,
      owner: string,
      giver: string | null,
      parent: string,
      title: string,
      at: number,
    ): void => {
      world.db
        .prepare(
          `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
           VALUES (?, ?, (SELECT coalesce(max(number), 0) + 1 FROM work WHERE parent_id = ?), ?, ?, ?, 'its brief', ?)`,
        )
        .run(id, parent, parent, owner, giver, title, at)
    }
    const aFile = (work: string, addedBy: string): void => {
      world.db
        .prepare(
          `INSERT INTO work_resource (id, work_id, role, sha256, name, bytes, added_by_session_id, created_at)
           VALUES (?, ?, 'input', ?, 'notes.md', 3, ?, 1)`,
        )
        .run(`res_${work}`, work, 'a'.repeat(64), addedBy)
    }
    const refusal = (): string => {
      const verdict = world.host.deleteVerdict(pm)
      return verdict.ok ? 'ok' : verdict.refusal
    }
    return { pm, helper, outsider, called, rootOf, aPiece, aFile, refusal }
  }

  it('names the work an outside conversation gave, the first it gave where there are two', async () => {
    const g = await aGroupAndAnOutsider()
    g.aPiece('w_later', g.helper, g.outsider, g.rootOf(g.outsider), 'Print the posters', 20)
    g.aPiece('w_first', g.helper, g.outsider, g.rootOf(g.outsider), 'Check the logs', 10)
    expect(g.refusal()).toContain(
      `${g.called(g.outsider)} gave work “Check the logs” to its helper ${g.called(g.helper)}, and`,
    )
  })

  it('names the work an outside conversation holds from the group', async () => {
    const g = await aGroupAndAnOutsider()
    g.aPiece('w_held', g.outsider, g.helper, g.rootOf(g.outsider), 'Count the chairs', 10)
    expect(g.refusal()).toContain(
      `${g.called(g.outsider)} holds work “Count the chairs” that its helper ${g.called(g.helper)} gave it, and`,
    )
  })

  it('names the outside work the group added files to', async () => {
    const g = await aGroupAndAnOutsider()
    g.aPiece('w_theirs', g.outsider, null, g.rootOf(g.outsider), 'The brochure', 10)
    g.aFile('w_theirs', g.helper)
    expect(g.refusal()).toContain(
      `its helper ${g.called(g.helper)} added files to ${g.called(g.outsider)}’s work “The brochure”, and`,
    )
  })

  it('says only “work” where that work has no title', async () => {
    const g = await aGroupAndAnOutsider()
    world.db.prepare('UPDATE work SET title = NULL WHERE id = ?').run(g.rootOf(g.outsider))
    g.aFile(g.rootOf(g.outsider), g.helper)
    expect(g.refusal()).toContain(`added files to ${g.called(g.outsider)}’s work, and`)
  })

  it('names the outside work that hangs below the group’s', async () => {
    const g = await aGroupAndAnOutsider()
    g.aPiece('w_below', g.outsider, null, g.rootOf(g.pm), 'Book the room', 10)
    expect(g.refusal()).toContain(
      `${g.called(g.outsider)} holds work “Book the room” that hangs below ${g.called(g.pm)}’s, and`,
    )
  })
})
