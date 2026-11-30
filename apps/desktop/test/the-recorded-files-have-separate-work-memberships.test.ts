import { callOn } from './helpers/call-tool'
import { readFileSync, symlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  installReplyKeepsFilesFixture,
  root,
  db,
  store,
  host,
  buildHost,
  toolsOf,
  ledger,
  workWasGiven,
  taskOf,
  reply,
  wrote,
  keptHashes,
  shaOf,
} from './helpers/a-reply-keeps-files-fixture'

/**
 * A reply keeps the files it was handed exactly as they were: the recorded files have separate work
 * memberships. Split from `a-reply-keeps-the-files-it-was-handed-exactly-as-they-were.test.ts`, with the same describe name.
 */

describe('D-016b · a reply keeps the files it was handed exactly as they were', () => {
  installReplyKeepsFilesFixture()

  describe('the recorded files have separate work memberships', () => {
    it('selects the listed main document by a resolved relative spelling', async () => {
      const { pm, worker, task } = await workWasGiven()
      const paths = [wrote('notes.md', '# Notes'), wrote('result.md', '# Result')]
      const folder = store.recordedOne(worker)?.cwd
      if (folder == null) throw new Error('the worker has no recorded folder')
      const main = relative(folder, paths[1]!)
      expect(main).not.toBe(paths[1])
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: paths,
        result_document: main,
      })
      expect(landed.outcome).toBe('ok')
      const ids = landed.resources as string[]
      expect(ids).toHaveLength(2)
      expect(landed.result_document).toBe(ids[1])
      expect(taskOf(worker, task)?.resultDocument).toBe(ids[1])
      expect(landed.receipt).toMatchObject({
        recorded: { kind: 'reply', id: task, taskLabel: taskOf(worker, task)?.label },
        recipient: { id: pm, title: expect.any(String) },
        attachments: [
          { resource: ids[0], name: 'notes.md' },
          { resource: ids[1], name: 'result.md' },
        ],
      })
      expect(keptHashes()).toEqual(paths.map((path) => shaOf(readFileSync(path))).sort())
    })

    it('records the actual overflow ID alongside a separately selected result document', async () => {
      const { worker, task } = await workWasGiven()
      const paths = [wrote('notes.md', '# Notes'), wrote('result.md', '# Result')]
      const summary = 'The full result. '.repeat(150)
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary,
        resource_paths: paths,
        result_document: paths[1],
      })
      expect(landed.outcome).toBe('ok')
      const rows = store.resourcesOf(task)
      const result = rows.find(({ name }) => name === 'result.md')
      const overflow = rows.find(({ name }) => name === 'summary.txt')
      if (result === undefined || overflow === undefined) {
        throw new Error('the result document or summary attachment was not recorded')
      }
      expect(rows).toHaveLength(3)
      expect(landed.result_document).toBe(result.resource)
      expect(landed.resources).toContain(overflow.resource)
      expect(landed.receipt).toMatchObject({
        attachments: [
          { resource: rows.find(({ name }) => name === 'notes.md')?.resource, name: 'notes.md' },
          { resource: result.resource, name: 'result.md' },
          { resource: overflow.resource, name: 'summary.txt', overflowField: 'summary' },
        ],
      })
      const event = ledger(worker).find((one) => one.type === 'work_replied')
      expect(event).toMatchObject({
        resources: landed.resources,
        resultDocument: result.resource,
        summary: expect.stringContaining(overflow.resource),
      })
    })

    it('records an optional main document by returned id in the same reply and preserves it on a fresh host', async () => {
      const { worker, task } = await workWasGiven()
      const paths = [wrote('notes.md', '# Notes'), wrote('result.html', '<title>Result</title>')]
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: paths,
        result_document: paths[1],
      })
      expect(landed.outcome).toBe('ok')
      const ids = landed.resources as string[]
      expect(landed.result_document).toBe(ids[1])
      const event = ledger(worker).find((one) => one.type === 'work_replied')
      expect(event).toMatchObject({ resources: ids, resultDocument: ids[1] })
      expect(taskOf(worker, task)?.resultDocument).toBe(ids[1])
      const files = buildHost().filesKept({ scope: 'piece', piece: task })
      expect(files.ok).toBe(true)
      if (!files.ok) throw new Error('no files')
      expect(files.files.map((file) => [file.resourceId, file.mainResult ?? false]).sort()).toEqual(
        [
          [ids[0], false],
          [ids[1], true],
        ].sort(),
      )
      expect(JSON.stringify(event)).not.toContain(paths[1])
    })

    it.each(['automatic', 'explicit'] as const)(
      'keeps no main id after a rolled-back %s-main transaction',
      async (kind) => {
        const { worker, task } = await workWasGiven()
        const path = wrote('result.md', '# Result')
        const original = store.atomically.bind(store)
        const failure = vi.spyOn(store, 'atomically').mockImplementationOnce((write) =>
          original(() => {
            write()
            throw new Error('fictional reply transaction failure')
          }),
        )
        await expect(
          reply(worker, {
            piece: task,
            outcome: 'done',
            summary: 'Delivered.',
            resource_paths: [path],
            ...(kind === 'explicit' ? { result_document: path } : {}),
          }),
        ).rejects.toThrow(/could not save/)
        failure.mockRestore()
        expect(store.resourcesOf(task)).toEqual([])
        expect(ledger(worker).filter((one) => one.type === 'work_replied')).toEqual([])
        expect(taskOf(worker, task)?.state).not.toBe('answered')
        expect(taskOf(worker, task)?.resultDocument).toBeUndefined()
        const retried = await reply(worker, {
          piece: task,
          outcome: 'done',
          summary: 'Still delivered.',
          resource_paths: [path],
          ...(kind === 'explicit' ? { result_document: path } : {}),
        })
        expect(retried.outcome).toBe('ok')
        expect(retried.resources).toHaveLength(1)
        expect(retried.result_document).toBe((retried.resources as string[])[0])
        expect(store.resourcesOf(task)).toHaveLength(1)
        expect(ledger(worker).filter((one) => one.type === 'work_replied')).toHaveLength(1)
      },
    )

    it('binds designation refusals to the final prose and one app-only receipt before IO or copies', async () => {
      const { worker, task } = await workWasGiven()
      const image = wrote('image.png', Buffer.from([1, 2, 3]))
      const alias = join(root, 'caller-picture-alias.md')
      symlinkSync(image, alias)
      const absent = join(root, 'fictional-unreadable', 'caller-secret.md')
      const pdf = wrote('caller-main.pdf', Buffer.from('%PDF-fictional'))
      const reason =
        'Not sent: The main result document must be a Markdown file or page listed in resources. Nothing was recorded.'
      const tool = toolsOf(worker).tools.find((one) => one.name === 'reply_to_parent')!
      for (const args of [
        { resource_paths: [join(root, 'also-unreadable.md')], result_document: absent },
        {
          resource_paths: [join(root, 'fictional-unreadable', 'sibling.md')],
          result_document: absent,
        },
        { resource_paths: [wrote('valid.md', '# Valid'), alias], result_document: alias },
        { resource_paths: [pdf], result_document: pdf },
      ]) {
        const before = ledger(worker).filter((one) => one.type === 'tool_refused').length
        const hashes = keptHashes()
        const answered = await tool.call({
          piece: task,
          outcome: 'done',
          summary: 'Delivered.',
          ...args,
        })
        expect(answered.structured).toEqual({
          outcome: 'refused',
          rail: 'result-document-not-returned',
          reason,
          detail: {
            path: args.result_document,
            resultDocumentProblem: args.result_document === absent ? 'not-listed' : 'not-document',
          },
          permanence: 'permanent',
          retryable: false,
          remedy: null,
        })
        const cause = args.result_document === absent ? 'not listed' : 'not Markdown or a page'
        expect(answered.text).toBe(`${reason} ${args.result_document} is ${cause}.`)
        expect(answered.text.match(/Nothing was recorded\./g)).toHaveLength(1)
        expect(answered.text).not.toContain('This exact call can never succeed.')
        const told = reason
        const carriers = ledger(worker)
          .filter((one) => one.type === 'tool_refused')
          .slice(before)
        expect(carriers).toEqual([
          {
            type: 'tool_refused',
            tool: 'reply_to_parent',
            rail: 'result-document-not-returned',
            permanence: 'permanent',
            retryable: false,
            remedy: null,
            told: { text: told, dropped: 0 },
          },
        ])
        expect(answered.text.startsWith(told)).toBe(true)
        expect(JSON.stringify(carriers)).not.toContain(args.result_document)
        expect(store.resourcesOf(task)).toEqual([])
        expect(keptHashes()).toEqual(hashes)
        expect(ledger(worker).filter((one) => one.type === 'work_replied')).toEqual([])
        expect(taskOf(worker, task)?.state).not.toBe('answered')
      }
      const text = wrote('valid-result.md', '# Resolved text')
      const textAlias = join(root, 'caller-text-alias.png')
      symlinkSync(text, textAlias)
      const answered = await tool.call({
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: [textAlias],
        result_document: textAlias,
      })
      expect(answered.structured).toMatchObject({ outcome: 'ok' })
      const resources = answered.structured!['resources'] as string[]
      expect(resources).toHaveLength(1)
      expect(answered.structured!['result_document']).toBe(resources[0])
      expect(store.resourcesOf(task)).toMatchObject([
        { resource: resources[0], name: 'valid-result.md' },
      ])
      expect(taskOf(worker, task)?.resultDocument).toBe(resources[0])
      expect(keptHashes()).toEqual([shaOf(Buffer.from('# Resolved text'))])
    })

    it('refuses an unreturned or non-document designation before copying files or closing the piece', async () => {
      const { worker, task } = await workWasGiven()
      const path = wrote('result.md', '# Result')
      const image = wrote('image.png', Buffer.from([1, 2, 3]))
      for (const args of [
        { resource_paths: [path], result_document: wrote('outside.md', '# Unreturned') },
        { resource_paths: [path, image], result_document: image },
      ]) {
        const before = store.resourcesOf(task)
        const hashes = keptHashes()
        const refusalCount = ledger(worker).filter((one) => one.type === 'tool_refused').length
        const refused = await reply(worker, {
          piece: task,
          outcome: 'done',
          summary: 'Delivered.',
          ...args,
        })
        expect(refused).toMatchObject({
          outcome: 'refused',
          rail: 'result-document-not-returned',
          permanence: 'permanent',
          retryable: false,
          reason:
            'Not sent: The main result document must be a Markdown file or page listed in resources. Nothing was recorded.',
        })
        expect(store.resourcesOf(task)).toEqual(before)
        expect(keptHashes()).toEqual(hashes)
        expect(ledger(worker).filter((one) => one.type === 'work_replied')).toHaveLength(0)
        expect(ledger(worker).filter((one) => one.type === 'tool_refused')).toHaveLength(
          refusalCount + 1,
        )
        expect(taskOf(worker, task)?.state).not.toBe('answered')
        expect(
          JSON.stringify(ledger(worker).filter((one) => one.type === 'tool_refused')),
        ).not.toContain(args.result_document)
      }
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: [path],
      })
      expect(landed.outcome).toBe('ok')
      expect(taskOf(worker, task)?.resultDocument).toBe((landed.resources as string[])[0])
    })

    it('keeps working copies distinct from returned copies and names a sole result document', async () => {
      const { worker, pmTools, task } = await workWasGiven()
      const path = wrote('report.md', '# Result\n')
      const input = await callOn(pmTools, 'update_work', { piece: task, resources: [path] })
      const working = await callOn(toolsOf(worker), 'update_work', {
        piece: task,
        resources: [path],
      })
      expect(input.outcome).toBe('ok')
      expect(working.outcome).toBe('ok')
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: [path, wrote('picture.png', Buffer.from([1, 2, 3]))],
      })
      expect(landed.outcome).toBe('ok')
      const changes = db.prepare('SELECT total_changes() AS count').get()
      const files = host.filesKept({ scope: 'piece', piece: task })
      expect(db.prepare('SELECT total_changes() AS count').get()).toEqual(changes)
      expect(files.ok).toBe(true)
      if (!files.ok) throw new Error('files were not read')
      expect(
        files.files.map((file) => [file.name, file.group, file.mainResult ?? false]).sort(),
      ).toEqual(
        [
          ['report.md', 'brief', false],
          ['report.md', 'working', false],
          ['report.md', 'result', true],
          ['picture.png', 'attachments', false],
        ].sort(),
      )
      expect(
        new Set(files.files.filter((file) => file.name === 'report.md').map((file) => file.sha256))
          .size,
      ).toBe(1)
      expect(new Set(files.files.map((file) => file.resourceId)).size).toBe(4)
      expect(taskOf(worker, task)?.resources).toEqual(landed.resources)
      const reopenedHost = buildHost()
      const reread = reopenedHost.filesKept({ scope: 'piece', piece: task })
      expect(reread).toEqual(files)
    })

    it('does not invent a main document among several returned text documents or an image-only reply', async () => {
      for (const paths of [
        [wrote('one.md', '# One'), wrote('two.html', '<title>Two</title>')],
        [wrote('only.pdf', Buffer.from('%PDF-fictional'))],
      ]) {
        const { worker, task } = await workWasGiven()
        const landed = await reply(worker, {
          piece: task,
          outcome: 'done',
          summary: 'Delivered.',
          resource_paths: paths,
        })
        expect(landed.outcome).toBe('ok')
        const files = host.filesKept({ scope: 'piece', piece: task })
        expect(files.ok).toBe(true)
        if (!files.ok) throw new Error('files were not read')
        expect(files.files).toHaveLength(paths.length)
        expect(files.files.every((file) => file.mainResult === undefined)).toBe(true)
        expect(files.files.map((file) => file.group)).toEqual(
          paths.length === 2 ? ['result', 'result'] : ['attachments'],
        )
      }
    })

    it('keeps unread reply membership unknown rather than claiming a returned file is working', async () => {
      const { worker, task } = await workWasGiven()
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'Delivered.',
        resource_paths: [wrote('one.md', '# One')],
      })
      expect(landed.outcome).toBe('ok')
      db.prepare(
        "UPDATE events SET payload = ? WHERE session_id = ? AND type = 'work_replied'",
      ).run('{broken', worker)
      const files = host.filesKept({ scope: 'piece', piece: task })
      expect(files.ok).toBe(true)
      if (!files.ok) throw new Error('files were not read')
      expect(files.files).toHaveLength(1)
      expect(files.files[0]?.group).toBeUndefined()
      expect(files.files[0]?.mainResult).toBeUndefined()
      expect(files.files[0]?.resourceId).toBe((landed.resources as string[])[0])
    })
  })
})
