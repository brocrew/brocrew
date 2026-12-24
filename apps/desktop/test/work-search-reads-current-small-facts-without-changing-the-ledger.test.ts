import { callOn } from './helpers/call-tool'
import { textOfTheKeptFile } from './lib/kept-file-named'
import { navigationReply } from './helpers/navigation-reply'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { WorkSearchPageBudget, workSearchMaterialization } from '../src/main/db/bounded-work-search'
import type { WorkSearchReader } from '../src/main/database/work-search-reader'
import type { WorkSearchPage } from '../src/shared/work-search'
import { workSearchQuery, clippedWorkText } from '../src/shared/work-search'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import {
  installReplyKeepsFilesFixture,
  userData,
  db,
  store,
  host,
  window,
  buildHost,
  personOpens,
  bringIdentityIntoBeing,
  toolsOf,
  ledger,
  workWasGiven,
  reply,
  wrote,
} from './helpers/a-reply-keeps-files-fixture'

/**
 * A reply keeps the files it was handed exactly as they were: work search reads current small facts
 * without changing the ledger. Split from `a-reply-keeps-the-files-it-was-handed-exactly-as-they-were.test.ts`, with the same describe name.
 */

describe('D-016b · a reply keeps the files it was handed exactly as they were', () => {
  installReplyKeepsFilesFixture()

  describe('work search reads current small facts without changing the ledger', () => {
    it('keeps scoped palette matches and exposes briefs and statuses through public conversation search', async () => {
      const { worker, task, pmTools } = await workWasGiven('searchable title')
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'searchable result',
        resource_paths: [wrote('result.md', '# Body-only canary')],
      })
      expect(landed.outcome).toBe('ok')
      const otherConversation = await personOpens('worker-1')
      await host.send(otherConversation, 'Please take on this separate search example.', window)
      const taken = await callOn(toolsOf(otherConversation), 'take_on_work', {
        definition_of_done: 'done-condition-canary',
        title: 'searchable second',
        brief: 'brief-only-canary',
      })
      expect(taken.outcome).toBe('ok')
      const unrelated = await workWasGiven('unrelated')
      await callOn(unrelated.pmTools, 'update_work', {
        piece: unrelated.task,
        brief: 'searchable',
        status: 'status-only-canary',
      })
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'))
      const withSearch = buildHost({
        read: async (caller, query) => engine.read(caller, query),
        close: async () => undefined,
      })
      const search = async (words: string) => {
        const answer = await callOn(agentToolsFor(withSearch, worker), 'search_work', { words })
        expect(answer.outcome, JSON.stringify(answer)).toBe('ok')
        return answer.hits as WorkSearchPage['hits']
      }
      const read = (caller: string, scope: 'mine' | 'this-conversation' | 'all', words: string) => {
        const answer = engine.read(caller, { scope, words })
        expect(answer.ok, JSON.stringify(answer)).toBe(true)
        if (!answer.ok) throw new Error('no search page')
        return { ...answer.page, hits: answer.page.hits.flatMap((row) => row.matched_tasks) }
      }
      try {
        const mine = read(worker, 'mine', 'SEARCHABLE')
        expect(mine.rows_unread).toBe(0)
        expect(mine.ledgers_skipped).toBe(0)
        expect(mine.hits.map((hit) => hit.piece)).toEqual(
          expect.arrayContaining([task, taken.piece]),
        )
        expect(mine.hits.some((hit) => hit.piece === unrelated.task)).toBe(false)
        expect(
          read(worker, 'this-conversation', 'searchable').hits.map((hit) => hit.piece),
        ).toEqual([task])
        expect(read(worker, 'all', 'brief-only-canary').hits).toEqual([])
        expect(read(worker, 'all', 'status-only-canary').hits).toEqual([])
        expect(read(worker, 'all', 'Body-only').hits).toEqual([])
        expect(read(worker, 'all', 'done-condition-canary').hits.map((hit) => hit.piece)).toEqual([
          taken.piece,
        ])
        expect(await search('brief-only-canary')).toMatchObject([
          { conversation: otherConversation, matched_tasks: [{ piece: taken.piece }] },
        ])
        expect(await search('status-only-canary')).toMatchObject([
          { conversation: unrelated.worker, matched_tasks: [{ piece: unrelated.task }] },
        ])
        expect(await search('Body-only')).toEqual([])
        const replyHit = read(worker, 'all', 'title result').hits.find((hit) => hit.piece === task)
        expect(replyHit).toMatchObject({
          state: 'answered',
          result: { outcome: 'done', summary: 'searchable result' },
          resource_ids: { result: landed.resources },
        })
        const rename = await callOn(pmTools, 'update_work', { piece: task, title: 'changed title' })
        expect(rename.outcome).toBe('ok')
        expect(read(worker, 'all', 'changed result').hits.some((hit) => hit.piece === task)).toBe(
          true,
        )
      } finally {
        engine.close()
      }
    })

    it('carries complete and partial reader facts once through the final search tool', async () => {
      const { worker } = await workWasGiven()
      for (const partial of [false, true]) {
        const page: WorkSearchPage = {
          hits: [
            {
              conversation: worker,
              address: 'W9.1',
              title: 'Fictional job',
              line: 'conversation W9.1 · Fictional job',
              profile: 'worker-1',
              last_active_at: 0,
              status: 'Status sentence',
              tasks_omitted: 0,
              matched_tasks: [
                {
                  kind: 'piece',
                  piece: 'work_fictional',
                  label: 'W9.1',
                  title: 'Matched',
                  given_at: 0,
                  state: 'answered',
                  owner: { conversation: worker, name: 'Lena', profile: 'worker-1' },
                  giver: null,
                  result: { outcome: 'done', summary: 'Result sentence' },
                  status: 'Status sentence',
                  resource_ids: {
                    brief: ['res_brief'],
                    result: ['res_result'],
                    attachments: ['res_attachment'],
                    working: ['res_working'],
                  },
                  clipped: { title: true, result: true, status: true },
                  resources_omitted: 2,
                },
              ],
            },
          ],
          searched: 17,
          rows_unread: partial ? 2 : 0,
          ledgers_skipped: partial ? 1 : 0,
          complete: !partial,
          next_cursor: partial ? 'opaque-next' : null,
        }
        const reader: WorkSearchReader = {
          read: vi.fn().mockResolvedValue({ ok: true, page }),
          close: async () => undefined,
        }
        const withSearch = buildHost(reader)
        const before = db.prepare('SELECT total_changes() AS count').get()
        const tool = agentToolsFor(withSearch, worker).tools.find(
          (one) => one.name === 'search_work',
        )!
        const answer = await tool.call({ words: 'PRIVATE_QUERY_CANARY', limit: 1 })
        expect(reader.read).toHaveBeenCalledExactlyOnceWith(worker, {
          words: 'PRIVATE_QUERY_CANARY',
          limit: 1,
        })
        expect(answer.structured).toEqual({ outcome: 'ok', ...page })
        const hit =
          'conversation W9.1 · Fictional job · worker-1 · last active 1970-01-01T00:00:00.000Z\nStatus: Status sentence\nTask W9.1 · Matched'
        const facts = `Searched: 17; rows_unread: ${partial ? 2 : 0}; ledgers_skipped: ${partial ? 1 : 0}; complete: ${!partial}.`
        const transcriptHint = 'To search what was said in conversations, use search_past_work.'
        const paragraphs = partial
          ? [
              hit,
              transcriptHint,
              facts,
              'Some work could not be read.',
              'Older work has not been searched yet. next_cursor: opaque-next',
              'Results may change when work is edited.',
            ]
          : [hit, transcriptHint, facts, 'Results may change when work is edited.']
        const reply = navigationReply(answer.text)
        expect(reply.prose).toBe(paragraphs.join('\n\n'))
        expect(reply.links).toEqual([])
        expect(answer.text).not.toContain('PRIVATE_QUERY_CANARY')
        expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(before)
      }
    })

    it('omits two owners sharing a torn child ledger in either candidate order', async () => {
      const first = await workWasGiven('shared dependency first')
      const second = await workWasGiven('shared dependency second')
      await bringIdentityIntoBeing('shared-child')
      const a = await callOn(toolsOf(first.worker), 'give_work', {
        to: 'new',
        conversation_title: 'child A',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'shared-child',
        title: 'child A',
        brief: 'child A',
        under: first.task,
      })
      const b = await callOn(toolsOf(second.worker), 'give_work', {
        to: 'new',
        conversation_title: 'child B',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'shared-child',
        title: 'child B',
        brief: 'child B',
        under: second.task,
      })
      expect(a.outcome).toBe('ok')
      expect(b.outcome).toBe('ok')
      db.prepare('UPDATE work SET owner_session_id = ? WHERE id = ?').run(a.agent, b.piece)
      const event = db
        .prepare("SELECT id, payload FROM events WHERE session_id = ? AND type = 'work_given'")
        .get(a.agent) as { id: string; payload: string }
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'), () => 1)
      try {
        for (const reversed of [false, true]) {
          db.prepare('UPDATE work SET created_at = ? WHERE id = ?').run(
            reversed ? 10 : 20,
            first.task,
          )
          db.prepare('UPDATE work SET created_at = ? WHERE id = ?').run(
            reversed ? 20 : 10,
            second.task,
          )
          db.prepare('UPDATE work SET owner_session_id = ? WHERE id = ?').run(a.agent, b.piece)
          db.prepare('UPDATE events SET payload = ? WHERE id = ?').run('{torn', event.id)
          const before = db.prepare('SELECT total_changes() AS count').get()
          const bad = engine.read(first.worker, { scope: 'all', words: 'shared dependency' })
          expect(bad.ok).toBe(true)
          if (!bad.ok) throw new Error('no partial page')
          expect(bad.page.hits).toEqual([])
          expect(bad.page.rows_unread).toBeGreaterThan(0)
          expect(bad.page.complete).toBe(false)
          expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(before)
          db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(event.payload, event.id)
          db.prepare('UPDATE work SET owner_session_id = ? WHERE id = ?').run(b.agent, b.piece)
          const good = engine.read(first.worker, { scope: 'all', words: 'shared dependency' })
          expect(good.ok).toBe(true)
          if (!good.ok) throw new Error('no complete page')
          expect(
            good.page.hits
              .flatMap((row) => row.matched_tasks)
              .map((hit) => hit.piece)
              .sort(),
          ).toEqual([first.task, second.task].sort())
          expect(good.page.rows_unread + good.page.ledgers_skipped).toBe(0)
          expect(good.page.complete).toBe(true)
        }
      } finally {
        engine.close()
      }
    })

    it('keeps an overflowed engine candidate behind its cursor and returns it on the next page', async () => {
      const pending = await workWasGiven('budget continuation pending')
      const first = await workWasGiven('budget continuation first')
      for (const one of [pending, first])
        expect(
          (
            await reply(one.worker, {
              piece: one.task,
              outcome: 'done',
              summary: 'budget continuation result',
            })
          ).outcome,
        ).toBe('ok')
      const original = WorkSearchPageBudget.prototype.database
      let consumed = false
      let sawBudgetOverflow = false
      const hook = vi
        .spyOn(WorkSearchPageBudget.prototype, 'database')
        .mockImplementation(function (this: WorkSearchPageBudget, source) {
          const bounded = original.call(this, source)
          return new Proxy(bounded, {
            get: (target, key) => {
              if (key === 'prepare')
                return (sql: string) => {
                  const statement = target.prepare(sql)
                  return new Proxy(statement, {
                    get: (prepared, method) => {
                      const value = Reflect.get(prepared, method, prepared) as unknown
                      if (typeof value !== 'function') return value
                      return (...args: unknown[]) => {
                        if (
                          !consumed &&
                          ['get', 'all', 'iterate'].includes(String(method)) &&
                          args.includes(pending.worker)
                        ) {
                          consumed = true
                          while (this.returnedRows < 50000) {
                            const ledger = workSearchMaterialization(this)
                            const room = Math.min(10000, 50000 - this.returnedRows)
                            expect(
                              ledger
                                .database(db)
                                .prepare(
                                  'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x < ?) SELECT x FROM n',
                                )
                                .all(room),
                            ).toHaveLength(room)
                          }
                          expect(this.returnedRows).toBe(50000)
                        }
                        try {
                          return Reflect.apply(value, prepared, args)
                        } catch (error) {
                          sawBudgetOverflow ||= this.overflowed
                          throw error
                        }
                      }
                    },
                  })
                }
              const value = Reflect.get(target, key, target) as unknown
              return typeof value === 'function' ? value.bind(target) : value
            },
          })
        })
      const before = db.prepare('SELECT total_changes() AS count').get()
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'), () => 1)
      try {
        const query = {
          scope: 'all' as const,
          words: 'budget continuation',
          state: 'answered' as const,
        }
        const head = engine.read(first.worker, query)
        expect(head.ok).toBe(true)
        if (!head.ok) throw new Error('no partial head')
        expect(consumed).toBe(true)
        expect(sawBudgetOverflow).toBe(true)
        expect(head.page.hits.flatMap((row) => row.matched_tasks).map((hit) => hit.piece)).toEqual([
          first.task,
        ])
        expect(head.page.complete).toBe(false)
        expect(head.page.next_cursor).not.toBeNull()
        const cursor = JSON.parse(
          Buffer.from(head.page.next_cursor!, 'base64url').toString('utf8'),
        ) as { after: { id: string } }
        expect(cursor.after.id).not.toBe(pending.worker)
        const tail = engine.read(first.worker, { ...query, cursor: head.page.next_cursor! })
        expect(tail.ok).toBe(true)
        if (!tail.ok) throw new Error('no continuation')
        expect(tail.page.hits.flatMap((row) => row.matched_tasks).map((hit) => hit.piece)).toEqual([
          pending.task,
        ])
        expect(tail.page.rows_unread + tail.page.ledgers_skipped).toBe(0)
        expect(tail.page.complete).toBe(true)
        expect(tail.page.next_cursor).toBeNull()
        expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(before)
      } finally {
        hook.mockRestore()
        engine.close()
      }
    })

    it('records one app-only refusal through the final search tool for each failure kind', async () => {
      const { worker } = await workWasGiven()
      const tool = toolsOf(worker).tools.find((one) => one.name === 'search_work')!
      const cases = [
        {
          kind: 'invalid' as const,
          args: { profile: 'caller-private-profile' },
          reason:
            'Use a profile that list_profiles names, and a from date that is not later than to.',
          permanence: 'permanent',
          clause: 'The same call would be refused again now.',
        },
        {
          kind: 'cursor-invalid' as const,
          args: { cursor: 'caller-private-cursor' },
          reason: 'That search cursor does not match this query. Start the search again.',
          permanence: 'permanent',
          clause: 'The same call would be refused again now.',
        },
        {
          kind: 'unavailable' as const,
          args: { words: 'caller-private-text' },
          reason: 'Work search failed to read the work. Try again.',
          permanence: 'while-this-holds',
          clause: 'This refusal holds only while the reason lasts.',
        },
      ]
      for (const one of cases) {
        const boundary = vi
          .spyOn(host, 'searchWork')
          .mockResolvedValue({ ok: false, reason: one.kind })
        const before = ledger(worker).filter((row) => row.type === 'tool_refused').length
        const answered = await tool.call(one.args)
        expect(boundary).toHaveBeenCalledTimes(1)
        boundary.mockRestore()
        const told = `${one.reason} ${one.clause}`
        expect(answered.structured).toEqual({
          outcome: 'refused',
          rail: `work-search-${one.kind}`,
          reason: one.reason,
          detail: {},
        })
        expect(answered.text).toBe(`refused (work-search-${one.kind}): ${told}`)
        const carriers = ledger(worker)
          .filter((row) => row.type === 'tool_refused')
          .slice(before)
        expect(carriers).toEqual([
          {
            type: 'tool_refused',
            tool: 'search_work',
            rail: `work-search-${one.kind}`,
            permanence: one.permanence,
            retryable: one.kind === 'unavailable',
            remedy: null,
            told: { text: told, dropped: 0 },
          },
        ])
        expect(JSON.stringify(carriers)).not.toContain('caller-private')
      }
    })

    it.each([
      [{ words: 'x '.repeat(21) }, 'words: at most 20 words'],
      [{ words: 'boats', limit: 51 }, 'limit: at most 50'],
      [{ words: 'boats', from: '2027-02-30' }, 'from: Invalid ISO date'],
      [
        { words: 'boats', scope: 'all' },
        '(request): unknown fields "scope" — it takes only profile, from, to, words, limit, cursor',
      ],
    ])('names the one field that is wrong, for %j', async (args, problem) => {
      const { worker } = await workWasGiven()
      const tool = toolsOf(worker).tools.find((one) => one.name === 'search_work')!
      const boundary = vi.spyOn(host, 'searchWork')
      const answered = await tool.call(args)
      expect(boundary).not.toHaveBeenCalled()
      expect(answered.structured).toMatchObject({
        rail: 'malformed-request',
        detail: { problems: [problem] },
      })
      expect(answered.text).toContain(`Problems: ${problem}`)
    })

    it('reads cross-profile hit ids and local edits while refusing missing resources', async () => {
      const producer = await workWasGiven('searchable resource')
      const landed = await reply(producer.worker, {
        piece: producer.task,
        outcome: 'done',
        summary: 'searchable result',
        resource_paths: [wrote('search-result.md', '# Existing resource reach')],
      })
      expect(landed.outcome).toBe('ok')
      const resource = (landed.resources as string[])[0]!
      const caller = await personOpens('other-reader')
      const before = await callOn(toolsOf(caller), 'read_document', { resource })
      expect(before).toMatchObject({ outcome: 'ok', resource })
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'))
      try {
        // A page may stop at its time budget with a cursor, so the walk follows it until the piece
        // is found or the search is complete, and each cursor must move on.
        const query = { scope: 'all', words: 'searchable', state: 'answered' } as const
        let cursor: string | undefined
        let hit
        for (;;) {
          const found = engine.read(caller, cursor === undefined ? query : { ...query, cursor })
          expect(found.ok).toBe(true)
          if (!found.ok) throw new Error('no page')
          hit = found.page.hits
            .flatMap((row) => row.matched_tasks)
            .find((one) => one.piece === producer.task)
          if (hit !== undefined || found.page.next_cursor === null) break
          expect(found.page.next_cursor).not.toBe(cursor)
          cursor = found.page.next_cursor
        }
        expect(hit?.resource_ids.result).toEqual([resource])
        expect(await callOn(toolsOf(caller), 'read_document', { resource })).toEqual(before)
        expect(
          await callOn(toolsOf(caller), 'read_document', { resource: 'res_fictional_missing' }),
        ).toMatchObject({ outcome: 'refused', rail: 'no-such-resource' })
        const row = store.resource(resource)!
        writeFileSync(join(resourcesRoot(userData), row.sha256, row.name), '# Changed bytes')
        expect(await callOn(toolsOf(caller), 'read_document', { resource })).toMatchObject({
          outcome: 'ok',
          form: 'markdown',
        })
        const reader = toolsOf(caller).tools.find((tool) => tool.name === 'read_document')!
        expect(textOfTheKeptFile((await reader.call({ resource })).text)).toBe('# Changed bytes')
      } finally {
        engine.close()
      }
    })

    it('pins continuation creation order and rejects a cursor for a different query', async () => {
      const first = await workWasGiven('searchable first')
      const second = await workWasGiven('searchable second')
      for (const one of [first, second])
        expect(
          (
            await reply(one.worker, {
              piece: one.task,
              outcome: 'done',
              summary: 'searchable result',
            })
          ).outcome,
        ).toBe('ok')
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'))
      try {
        const query = {
          scope: 'all' as const,
          state: 'answered' as const,
          words: 'searchable',
          limit: 1,
        }
        const head = engine.read(first.worker, query)
        expect(head.ok).toBe(true)
        if (!head.ok) throw new Error('no head')
        expect(head.page.hits.flatMap((row) => row.matched_tasks).map((hit) => hit.piece)).toEqual([
          second.task,
        ])
        expect(head.page.next_cursor).not.toBeNull()
        const added = await workWasGiven('searchable newer')
        expect(
          (
            await reply(added.worker, {
              piece: added.task,
              outcome: 'done',
              summary: 'searchable result',
            })
          ).outcome,
        ).toBe('ok')
        const cursor = head.page.next_cursor!
        expect(engine.read(first.worker, { ...query, words: 'changed', cursor })).toEqual({
          ok: false,
          reason: 'cursor-invalid',
        })
        expect(engine.read(second.worker, { ...query, cursor })).toEqual({
          ok: false,
          reason: 'cursor-invalid',
        })
        const tail = engine.read(first.worker, { ...query, cursor })
        expect(tail.ok).toBe(true)
        if (!tail.ok) throw new Error('no tail')
        expect(tail.page.hits.flatMap((row) => row.matched_tasks).map((hit) => hit.piece)).toEqual([
          first.task,
        ])
        expect(
          tail.page.hits.flatMap((row) => row.matched_tasks).some((hit) => hit.kind === 'root'),
        ).toBe(false)
        expect(
          tail.page.hits
            .flatMap((row) => row.matched_tasks)
            .some((hit) => hit.piece === added.task),
        ).toBe(false)
      } finally {
        engine.close()
      }
    })

    it('clips returned facts and stops at oversized ledger cells without reading file bytes', async () => {
      const one = await workWasGiven('searchable clipped')
      expect(
        (
          await reply(one.worker, {
            piece: one.task,
            outcome: 'done',
            summary: 'searchable ' + 'x'.repeat(800),
          })
        ).outcome,
      ).toBe('ok')
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'))
      try {
        const first = engine.read(one.worker, {
          scope: 'all',
          state: 'answered',
          words: 'searchable',
        })
        expect(first.ok).toBe(true)
        if (!first.ok) throw new Error('no clipped page')
        expect(first.page.hits).toHaveLength(1)
        expect(first.page.hits[0]?.matched_tasks[0]?.result?.summary).toHaveLength(320)
        expect(first.page.hits[0]?.matched_tasks[0]?.clipped.result).toBe(true)
        expect(first.page.rows_unread + first.page.ledgers_skipped).toBe(0)
        const row = db
          .prepare("SELECT payload FROM events WHERE session_id = ? AND type = 'work_replied'")
          .get(one.worker) as { payload: string }
        const large = {
          ...JSON.parse(row.payload),
          summary: 'searchable ' + 'x'.repeat(2 * 1024 * 1024),
        }
        db.prepare(
          "UPDATE events SET payload = ? WHERE session_id = ? AND type = 'work_replied'",
        ).run(JSON.stringify(large), one.worker)
        const bounded = engine.read(one.worker, {
          scope: 'all',
          state: 'answered',
          words: 'searchable',
        })
        expect(bounded.ok).toBe(true)
        if (!bounded.ok) throw new Error('no partial page')
        expect(bounded.page.hits).toEqual([])
        expect(bounded.page.rows_unread + bounded.page.ledgers_skipped).toBeGreaterThan(0)
        expect(bounded.page.complete).toBe(false)
        expect(bounded.page.searched).toBeGreaterThan(0)
      } finally {
        engine.close()
      }
    })

    it('reports a malformed owner ledger as partial and preserves readable work', async () => {
      const good = await workWasGiven('searchable good')
      const bad = await workWasGiven('searchable bad')
      for (const one of [good, bad])
        expect(
          (
            await reply(one.worker, {
              piece: one.task,
              outcome: 'done',
              summary: 'searchable result',
            })
          ).outcome,
        ).toBe('ok')
      db.prepare(
        "UPDATE events SET payload = ? WHERE session_id = ? AND type = 'work_replied'",
      ).run('{broken', bad.worker)
      const before = db.prepare('SELECT total_changes() AS count').get()
      const engine = new WorkSearchEngine(join(userData, 'brobot2.sqlite'))
      try {
        const read = engine.read(good.worker, {
          scope: 'all',
          words: 'searchable',
          state: 'answered',
        })
        expect(read.ok).toBe(true)
        if (!read.ok) throw new Error('no page')
        expect(read.page.hits.flatMap((row) => row.matched_tasks).map((hit) => hit.piece)).toEqual([
          good.task,
        ])
        expect(read.page.rows_unread + read.page.ledgers_skipped).toBeGreaterThan(0)
        expect(read.page.complete).toBe(false)
        expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(before)
      } finally {
        engine.close()
      }
      expect(workSearchQuery.safeParse({ scope: 'all', words: 'word '.repeat(21) }).success).toBe(
        false,
      )
      expect(workSearchQuery.safeParse({ scope: 'all', limit: 51 }).success).toBe(false)
      expect(clippedWorkText('a'.repeat(319) + '😀' + 'z', 320)).toEqual({
        text: 'a'.repeat(319),
        clipped: true,
      })
    })
  })
})
