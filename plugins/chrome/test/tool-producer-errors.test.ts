import { expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createToolServer } from '../src/shared/toolServer.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { ToolError } from '../src/tools/schema.js'
import { OperationBlockedError } from '../src/shared/browser/browser-lease.js'
import { harness, removeHarness } from './fakes.js'

const detail = 'net::ERR_CONNECTION_RESET at https://fictional.invalid/ ' + 'x'.repeat(2100)
it.each([
  ['browser failure', new Error(detail), detail, true],
  ['timeout', Object.assign(new Error(detail), { name: 'TimeoutError' }), detail, true],
  ['known refusal', new ToolError('fictional refusal'), 'fictional refusal', false],
  [
    'transition refusal',
    new OperationBlockedError(),
    'the profile is being restarted — call again in a few seconds',
    false,
  ],
] as const)('preserves production %s through MCP', async (_label, error, text, isError) => {
  const h = harness()
  h.profile('fern', { enabled: true })
  h.browser.ensureError = error
  const server = createToolServer({
    name: 'fictional',
    version: '1',
    tools: createAgentChromeTools(h.deps),
  })
  const client = new Client({ name: 'fictional', version: '1' })
  const [local, remote] = InMemoryTransport.createLinkedPair()
  await server.connect(remote)
  try {
    await client.connect(local)
    expect(
      await client.callTool({
        name: 'open_tab',
        arguments: { profile: 'fern', url: 'about:blank' },
      }),
    ).toEqual({
      content: [{ type: 'text', text: `Error: ${text}` }],
      ...(isError ? { isError: true } : {}),
    })
  } finally {
    await client.close()
    await server.close()
    await h.browser.close('fern')
    await removeHarness(h)
  }
})

const CLOSED = 'Target page, context or browser has been closed'
const LAUNCH_LOG =
  '\nBrowser logs:\n\n<launching> /Fictional/Google Chrome --user-data-dir=/Users/fern/fictional'
async function withTools(use: (h: ReturnType<typeof harness>, run: Run) => Promise<void>) {
  const h = harness()
  h.profile('fern', { enabled: true })
  const tools = createAgentChromeTools(h.deps)
  try {
    await use(h, async (tool, args, signal) =>
      tools.find((t) => t.definition.name === tool)!.execute(args, { signal }),
    )
  } finally {
    await h.browser.close('fern')
    await removeHarness(h)
  }
}
type Run = (
  tool: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<{ content: Array<{ text: string }> }>
async function evaluateFailingWith(error: Error, h: ReturnType<typeof harness>, run: Run) {
  const opened = await run('open_tab', { profile: 'fern', url: 'about:blank' })
  const { tabId } = JSON.parse(opened.content[0].text) as { tabId: string }
  h.browser.pages.get('fern')![0].evaluate = () => Promise.reject(error)
  return run('evaluate', { tabId, expression: '1' })
}

it('gives only the reason when Chrome goes away during evaluate, without its launch log', () =>
  withTools(async (h, run) => {
    await expect(
      evaluateFailingWith(new Error(`page.evaluate: ${CLOSED}${LAUNCH_LOG}`), h, run),
    ).rejects.toMatchObject({ message: `page.evaluate: ${CLOSED}` })
  }))

it('keeps the launch log when Chrome did not start', () =>
  withTools(async (h, run) => {
    const words = `browserType.launchPersistentContext: ${CLOSED}${LAUNCH_LOG}`
    h.browser.ensureError = new Error(words)
    await expect(run('open_tab', { profile: 'fern', url: 'about:blank' })).rejects.toMatchObject({
      message: words,
    })
  }))

it('passes on a cancelled call as it is', () =>
  withTools(async (h, run) => {
    const cancelled = new DOMException('This operation was aborted', 'AbortError')
    await expect(evaluateFailingWith(cancelled, h, run)).rejects.toBe(cancelled)
  }))
