import './helpers/runtimes-with-no-host'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { z } from 'zod'
import { CodexRuntime } from '../src/codex'
import type { AgentToolset } from '../src/agent-tools'
import { FakeTransport, adopt, okThread } from './helpers/fake-codex-transport'

/**
 * What a fresh start and a resume send, as bytes: `thread/start` and `thread/resume`, key order
 * included, and the launch settings read back from the handle, for model and developer hint absent,
 * empty and given, beside effort, work folders, external and managed MCP and the core tools.
 * The expected text comes from before the two requests shared their common part, with the
 * required setting added to the owned relay for Card 942.
 */
const GOLDEN = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'codex-thread-opening.json',
)

const tools: AgentToolset = {
  server: 'brobot',
  instructions: 'reach the app',
  tools: [
    {
      name: 'spawn_agent',
      description: 'Create another agent.',
      beyondItsRails: 'it-starts-something-outside-this-app',
      input: { profile_slug: z.string() },
      call: async () => ({ text: 'spawned', structured: { outcome: 'ok' } }),
    },
  ],
}

const extras = {
  none: {},
  effort: { reasoningEffort: 'high' },
  folders: { workFolders: ['/fictional/shared', '/fictional/other'] },
  external: {
    externalMcp: {
      servers: [
        { name: 'first', url: 'http://127.0.0.1:7001/mcp' },
        { name: 'second', url: 'http://127.0.0.1:7002/mcp' },
      ],
    },
  },
  managed: {
    managedPluginMcp: [
      { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'a'.repeat(64) },
    ],
  },
  core: { agentTools: tools },
  everything: {
    reasoningEffort: 'low',
    workFolders: ['/fictional/shared'],
    externalMcp: {
      servers: [{ name: 'first', url: 'http://127.0.0.1:7001/mcp' }],
    },
    managedPluginMcp: [
      { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'b'.repeat(64) },
    ],
    agentTools: tools,
  },
} as const

const models = [undefined, '', 'fictional-model'] as const
const hints = [undefined, '', 'Be brief.'] as const

// The core server's address and key differ on every launch; nothing else here does.
const settled = (text: string): string =>
  text
    .replace(/127\.0\.0\.1:(?!7001\b|7002\b|8123\b)\d+\/mcp/g, 'LOCAL/mcp')
    .replace(/Bearer (?![ab]{64}")[0-9a-zA-Z_-]{16,}/g, 'Bearer KEY')

let home: string
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'brobot2-codex-opening-'))
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

async function opened(
  door: 'start' | 'resume',
  approvalMode: 'ask' | 'auto',
  options: Record<string, unknown>,
): Promise<string> {
  const transport = new FakeTransport()
  transport.onRequest(`thread/${door}`, () => ({
    ...okThread('th_1'),
    ...(approvalMode === 'auto'
      ? {
          approvalPolicy: 'never',
          approvalsReviewer: 'user',
          sandbox: { type: 'dangerFullAccess' },
        }
      : {}),
  }))
  const runtime = new CodexRuntime(adopt(transport))
  const given = { providerHome: home, approvalMode, ...options }
  const handle =
    door === 'start'
      ? await runtime.start({ ...given, cwd: '/tmp/x' })
      : await runtime.resume(
          { provider: 'codex', sessionId: 'th_1', cwd: '/tmp/x', rotation: 0 },
          given,
        )
  try {
    const sent = transport.requests.find((one) => one.method === `thread/${door}`)
    return (
      settled(JSON.stringify({ method: sent?.method, params: sent?.params })) +
      '\n' +
      settled(JSON.stringify(handle.launchSettings))
    )
  } finally {
    await handle.close()
  }
}

it('start and resume send the pinned bytes, including required discovery for the owned relay', async () => {
  const seen: Record<string, string> = {}
  for (const door of ['start', 'resume'] as const) {
    for (const approvalMode of ['ask', 'auto'] as const) {
      for (const [extra, more] of Object.entries(extras)) {
        for (const model of models) {
          for (const systemHint of hints) {
            // Every model and hint beside the bare launch; the heavier launches beside the ends.
            const ends = model === undefined || model === 'fictional-model'
            if (
              extra !== 'none' &&
              !(ends && (systemHint === undefined || systemHint === 'Be brief.'))
            )
              continue
            const name = `${door}/${approvalMode}/${extra}/${JSON.stringify(model)}/${JSON.stringify(systemHint)}`
            seen[name] = await opened(door, approvalMode, {
              ...more,
              ...(model === undefined ? {} : { model }),
              ...(systemHint === undefined ? {} : { systemHint }),
            })
          }
        }
      }
    }
  }
  if (process.env['WRITE_CODEX_OPENING_GOLDEN'] === '1') {
    writeFileSync(GOLDEN, JSON.stringify(seen, null, 1) + '\n')
  }
  expect(seen).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')))
}, 120_000)
