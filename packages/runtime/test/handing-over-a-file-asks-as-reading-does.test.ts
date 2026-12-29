import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { WHY_THIS_GUARD_ASKS } from '../src/claude/claude-requests'
import { inARule, readingRule } from '../src/claude/reading-rules'
import type { ApprovalMode } from '../src/index'
import { firstOfType, guardDecides, has, startFake, toolOpts } from './fake-claude-query'

/** Under Ask, handing BroCrew a file asks exactly where Claude Code would ask before reading it. */

let root: string
const at = (...parts: string[]): string => join(root, ...parts)
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'handed-')))
  for (const folder of ['work', 'elsewhere (1)', 'kept']) mkdirSync(at(folder))
  for (const file of [
    'kept/recipe.md',
    'work/plan.md',
    'elsewhere (1)/note.md',
    'elsewhere (1)/list.md',
  ])
    writeFileSync(at(file), 'words')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const TOOL = 'mcp__brobot__message_agent'

/** A conversation whose Claude reads `free` unasked, and says so when it is asked for a file. */
async function talk(approvalMode: ApprovalMode, free: readonly string[] = [at('work', 'plan.md')]) {
  const readFile = vi.fn(async (path: string) => (free.includes(path) ? { contents: 'w' } : null))
  // A rule its launch comes with, as for the documents BroCrew keeps.
  const permissions = { allow: [readingRule(at('kept'))] }
  writeFileSync(at('work', 'settings.json'), JSON.stringify({ permissions }))
  const { fq, handle, canUse, events, consumer, sdkOptions } = await startFake({
    home: at('work'),
    approvalMode,
    agentTools: {
      server: 'brobot',
      tools: ['message_agent', 'save_theme'].map((name) => ({
        name,
        description: name,
        input: { resources: z.array(z.string()).optional() },
        call: async () => ({ text: 'sent' }),
      })),
    },
  })
  Object.assign(fq, { readFile })
  return {
    handle,
    events,
    readFile,
    /** What BroCrew says before Claude Code runs the tool. */
    decides: (input: Record<string, unknown>, tool = TOOL) =>
      guardDecides(sdkOptions(), tool, input),
    asks: (
      input: Record<string, unknown>,
      tool = TOOL,
      suggests?: PermissionUpdate[],
      more: { decisionReason?: string } = {},
    ) =>
      canUse(tool, input, {
        ...toolOpts('tu_1', suggests),
        ...more,
      } as never),
    end: async () => {
      await handle.close()
      fq.end()
      await consumer
    },
  }
}

it('a file Claude may read is handed over unasked, and any other asks', async () => {
  const { decides, end } = await talk('ask')
  expect(await decides({ text: 'hello' })).toBe('allow')
  expect(await decides({ resources: [at('work', 'plan.md')] })).toBe('allow')
  // As the tool takes it: from the conversation's folder.
  expect(await decides({ resources: ['plan.md'] })).toBe('allow')
  expect(await decides({ resources: ['../elsewhere (1)/note.md'] })).toBe('ask')
  expect(await decides({ resources: [at('elsewhere (1)', 'note.md')] })).toBe('ask')
  expect(await decides({ resources: ['plan.md', at('elsewhere (1)', 'note.md')] })).toBe('ask')
  await end()
})

it.each([
  ['resource_paths', (path: string) => ({ resource_paths: [path] })],
  ['inputs', (path: string) => ({ inputs: [path] })],
  ['result_document', (path: string) => ({ result_document: path })],
  ['recording', (path: string) => ({ recording: path })],
  ['a theme’s pictures', (path: string) => ({ assets: [{ name: 'a', path }] })],
])('wherever a tool names it: %s', async (_, input) => {
  const { decides, end } = await talk('ask')
  expect(await decides(input(at('elsewhere (1)', 'note.md')), 'mcp__brobot__save_theme')).toBe(
    'ask',
  )
  expect(await decides(input(at('work', 'plan.md')), 'mcp__brobot__save_theme')).toBe('allow')
  await end()
})

it('a file from a folder Claude has a rule to read in is handed over unasked', async () => {
  const { decides, end } = await talk('ask')
  expect(await decides({ resources: [at('kept', 'recipe.md')] })).toBe('allow')
  // By what a link leads to, not by where it stands.
  symlinkSync(at('elsewhere (1)'), at('kept', 'leads-out'), 'junction')
  expect(await decides({ resources: [at('kept', 'leads-out', 'note.md')] })).toBe('ask')
  await end()
})

it.each([
  ['for the conversation', 'allow_for_session', 'session', 'allow'],
  ['for good', 'allow_always', 'localSettings', 'allow'],
  ['once', 'allow', 'session', 'ask'],
] as const)(
  'a person who allowed reading a folder %s is asked as often for handing over from it',
  async (_, outcome, destination, then) => {
    const { asks, decides, events, handle, end } = await talk('ask')
    const input = { resources: [at('elsewhere (1)', 'list.md')] }
    expect(await decides(input)).toBe('ask')
    // As Claude Code writes it, with its own backslashes.
    const folder = inARule(at('elsewhere (1)')).replace(/[()]/g, '\\$&')
    const answer = asks({ file_path: at('elsewhere (1)', 'note.md') }, 'Read', [
      {
        type: 'addRules',
        rules: [{ toolName: 'Read', ruleContent: `/${folder}/**` }],
        behavior: 'allow',
        destination,
      },
    ])
    await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
    await handle.respondPermission('tu_1', { outcome })
    expect(await answer).toMatchObject({ behavior: 'allow' })
    expect(await decides(input)).toBe(then)
    // The folder beside it was never allowed.
    writeFileSync(at('elsewhere-too.md'), 'words')
    expect(await decides({ resources: [at('elsewhere-too.md')] })).toBe('ask')
    await end()
  },
)

it('a file that was allowed in another question in the meantime raises none of its own', async () => {
  const { asks, events, end } = await talk('ask')
  const input = { resources: [at('work', 'plan.md')] }
  const because = { decisionReason: WHY_THIS_GUARD_ASKS.files }
  expect(await asks(input, TOOL, undefined, because)).toEqual({ behavior: 'allow' })
  expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
  await end()
})

it('a file that is not there asks nobody: the tool says so', async () => {
  const { decides, end } = await talk('ask')
  expect(await decides({ resources: [at('elsewhere (1)', 'gone.md')] })).toBe('allow')
  await end()
})

it('under Auto nobody is asked, Claude neither', async () => {
  const { decides, readFile, end } = await talk('auto')
  expect(await decides({ resources: [at('elsewhere (1)', 'note.md')] })).toBe('allow')
  expect(readFile).not.toHaveBeenCalled()
  await end()
})

it('another server’s tool keeps Claude Code’s own asking', async () => {
  const { decides, end } = await talk('ask')
  const input = { resources: [at('elsewhere (1)', 'note.md')] }
  expect(await decides(input, 'mcp__mail__send')).toBe('left to the CLI')
  await end()
})

it('one question names every file that needs a yes, and only those', async () => {
  const { asks, events, handle, end } = await talk('ask')
  const files = [at('elsewhere (1)', 'note.md'), at('elsewhere (1)', 'list.md')]
  const answer = asks({ text: 'a long message', resources: ['plan.md', ...files] })
  await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
  const card = firstOfType(events, 'permission_request')
  expect(card).toMatchObject({ asks: 'hand-over-files', detail: files.join('\n') })
  expect(card.scope).toMatchObject({ paths: files, underDisclosed: false })
  expect(card.scope.availableDecisions).toEqual(['allow', 'deny', 'cancel'])
  await handle.respondPermission('tu_1', { outcome: 'allow' })
  expect(await answer).toEqual({ behavior: 'allow' })
  await end()
})

it('after a no the agent hears that nothing went out, and how to go on', async () => {
  const { asks, events, handle, end } = await talk('ask')
  const answer = asks({ text: 'hello', resources: [at('elsewhere (1)', 'note.md')] })
  await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
  await handle.respondPermission('tu_1', { outcome: 'deny' })
  expect(await answer).toEqual({
    behavior: 'deny',
    message:
      'The person said no to handing this over, so nothing was sent or changed. You can do the same without the file.',
  })
  await end()
})
