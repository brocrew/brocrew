import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { agentHost } from '@brobot2/runtime/host'
import type { RuntimeEvent } from '@brobot2/runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeQuery, collect, init } from '../../../packages/runtime/test/fake-claude-query'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: vi.fn(),
}))

const roots: string[] = []
afterEach(() => {
  vi.clearAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it.each(['live', 'replay'] as const)(
  'says a server has nobody signed in, in place of the advice to run /login, %s',
  async (delivery) => {
    const root = mkdtempSync(join(tmpdir(), 'claude-login-notice-'))
    roots.push(root)
    const fake = new FakeQuery()
    vi.mocked(query).mockReturnValue(fake as unknown as ReturnType<typeof query>)
    const runtime = agentHost({ claude: { program: () => 'claude' } }).runtimeFor(
      'claude',
      'default',
    )
    const handle = await runtime.start({ cwd: root, providerHome: join(root, 'profile') })
    const events: RuntimeEvent[] = []
    const consumed = collect(handle, events)
    const message = 'Not logged in · Please run /login'
    try {
      fake.emit(init(vi.mocked(query).mock.calls[0]![0].options!.sessionId!, root))
      fake.emit({
        type: 'assistant',
        message: {
          role: 'assistant',
          model: '<synthetic>',
          content: [{ type: 'text', text: message }],
        },
        error: 'authentication_failed',
      })
      await consumed
      const recorded: RuntimeEvent[] =
        delivery === 'replay' ? JSON.parse(JSON.stringify(events)) : events
      const state = createTranscript()
      for (const event of recorded) {
        // Marked as the app marks what a server's conversation reports.
        const marked = event.type === 'error' ? { ...event, onAServer: true as const } : event
        const row = transcriptMessageForDisplay({ event: marked }, 'claude')
        applyEvent(
          state,
          row.event,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          row.errorFacts,
        )
      }
      const said =
        "Claude isn't signed in on this server. Settings → Providers shows how to sign in."
      const notice = state.items.find((item) => item.kind === 'notice' && item.text === said)
      expect(notice).toBeDefined()
      expect(notice).not.toHaveProperty('signIn')
      expect(state.ended).toBe(true)
    } finally {
      fake.end()
      await handle.close()
    }
  },
)
