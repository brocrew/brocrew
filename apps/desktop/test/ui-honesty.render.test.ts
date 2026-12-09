import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import SubAgentEntry from '../src/renderer/src/components/SubAgentEntry.vue'
import ToolEntry from '../src/renderer/src/components/ToolEntry.vue'
import QuestionCard from '../src/renderer/src/components/QuestionCard.vue'
import UserMessage from '../src/renderer/src/components/UserMessage.vue'
import {
  applyEvent,
  appendUserMessage,
  createTranscript,
  markReadOnly,
  markReopened,
  type TranscriptState,
  type UserInputItem,
} from './lib/core-transcript'
import { renderChatMarkdown, renderMarkdown } from '../src/renderer/src/lib/markdown'
import type { RuntimeEvent } from '../src/shared/runtime-ipc'

/**
 * **Six places the app told the user something that was not true** (074, from 069 §2).
 *
 * Every case here is the same defect wearing different clothes: a value that was correct when it was
 * written, rendered as though it were still correct now. The rule the whole file is written to is
 * the dispatch's: *where the truth is unknown, say unknown* — so each test asserts BOTH that the
 * false statement is gone AND that what replaced it is a fact rather than a cheerier guess.
 *
 * ⚠️ **What this harness can and cannot prove.** `renderToString` has no DOM: no click fires, no
 * animation runs, no `:hover` resolves, and no computed re-evaluates after a reactive change. So a
 * claim like "the dot stops glowing" is asserted as *the class that carries the glow is not on the
 * element* — which is the honest form of it, and the strongest available here. `@vue/test-utils` +
 * jsdom is still not in this repo (flagged by 067, still open), and nothing below pretends otherwise.
 */

const render = (component: unknown, props: Record<string, unknown> = {}): Promise<string> =>
  renderToString(createSSRApp({ render: () => h(component as never, props) }))

const REQUEST: UserInputItem['request'] = {
  type: 'user_input_request',
  id: 'req_1',
  prompt: 'Ready to build this?',
  questions: [],
}

const card = (over: Partial<UserInputItem> = {}): UserInputItem & { at: number } => ({
  kind: 'userInput',
  id: 'ui_1',
  request: REQUEST,
  answered: null,
  note: null,
  refused: null,
  at: 1_000,
  ...over,
})

describe('§2.1 · a card cannot read "Answered" unless a human answered it', () => {
  it('says "Not answered" for a question teardown settled', async () => {
    // The exact state `settlePending` leaves behind: a note, and no answer. It used to read
    // "Answered", off a computed that was true for either field — the app stating a human decision
    // that was never made.
    const html = await render(QuestionCard, {
      item: card({ note: 'settled when the session closed' }),
    })
    expect(html).toContain('Not answered')
    expect(html).not.toContain('>Answered<')
    // The reason survives beside the verdict: what happened, and why it stopped being answerable.
    expect(html).toContain('settled when the session closed')
  })

  it('still says "Answered" when a human actually answered, and "Rejected" when they refused', async () => {
    // Non-vacuity. A fix that made the card never say "Answered" would pass every assertion above
    // and lose the disclosure entirely — and a refusal gets its own word, because the transcript is
    // where someone goes to find out what they agreed to.
    expect(await render(QuestionCard, { item: card({ answered: 'answered' }) })).toContain(
      'Answered',
    )
    expect(await render(QuestionCard, { item: card({ answered: 'rejected' }) })).toContain(
      'Rejected',
    )
  })

  it('a pending card still asks, and still offers the buttons', async () => {
    const html = await render(QuestionCard, { item: card() })
    expect(html).toContain('Needs your answer')
    expect(html).toContain('data-cy="user-input-answer"')
  })

  it('keeps the inputs dead for a settled card, however it settled', async () => {
    // The combined predicate was never wrong for THIS — only the word was. A teardown card must
    // still refuse input, or the fix would have traded a false label for a live control that
    // silently does nothing.
    const html = await render(QuestionCard, {
      item: card({
        request: {
          ...REQUEST,
          questions: [{ id: 'q1', prompt: 'which?', options: [{ label: 'a' }, { label: 'b' }] }],
        },
        note: 'settled when the session closed',
      }),
    })
    expect(html).toContain('disabled')
    expect(html).not.toContain('data-cy="user-input-answer"')
  })
})

describe('§2.3 · no "running…" for a process that died with its session', () => {
  const toolCall: RuntimeEvent = {
    type: 'tool_call',
    id: 'call_1',
    name: 'Bash',
    summary: 'npm test',
  }

  const openCall = (): TranscriptState => {
    const state = createTranscript()
    applyEvent(state, toolCall, 1_000)
    return state
  }

  const toolItem = (state: TranscriptState): Record<string, unknown> => {
    const item = state.items.find((entry) => entry.kind === 'tool')
    if (item === undefined) throw new Error('no tool row')
    return { ...item, at: 1_000 }
  }

  it('reads "running…" while it genuinely is', async () => {
    const html = await render(ToolEntry, { item: toolItem(openCall()) })
    expect(html).toContain('running…')
    expect(html).toContain('data-status="running"')
  })

  it('reads "did not finish" once the session it was running in is gone', async () => {
    const state = openCall()
    markReadOnly(state, 'this conversation is a recording')
    const html = await render(ToolEntry, { item: toolItem(state) })

    expect(html).toContain('did not finish')
    expect(html).not.toContain('running…')
    // ⚠️ The honest form of "the dot stops glowing": `status` drives `:class` on the dot, and
    // `.status-dot.running` is the rule carrying the accent and its glow. SSR cannot run CSS, so
    // this asserts the class that would apply it is not on the element.
    expect(html).not.toContain('data-status="running"')
    expect(html).toContain('data-status="unfinished"')
  })

  it('says the same on reopen — the last session died, whatever it was doing', async () => {
    const state = openCall()
    markReopened(state)
    expect(await render(ToolEntry, { item: toolItem(state) })).toContain('did not finish')
  })

  it('says it when the session ends mid-call, with no turn to close it', async () => {
    // `markTerminal`'s case: closed or fatally errored MID-call, so there is no `turn` event and
    // nothing left alive to send a `tool_result`.
    const state = openCall()
    applyEvent(state, { type: 'status', state: 'ended' }, 2_000)
    expect(await render(ToolEntry, { item: toolItem(state) })).toContain('did not finish')
  })

  it('says it when the turn was interrupted out from under the call', async () => {
    // 042 measured this ending. A `Bash` still on screen afterwards claims to be running inside a
    // turn the transcript itself says is over.
    const state = openCall()
    applyEvent(state, { type: 'turn', state: 'interrupted' }, 2_000)
    expect(await render(ToolEntry, { item: toolItem(state) })).toContain('did not finish')
  })

  it('never invents an outcome — the result stays absent, not failed', async () => {
    // ⚠️ The rule `stopRunningSubAgents` states and this had to inherit: *"we were not told how it
    // went"* is a different fact from "it failed", and only the provider states the second. A
    // synthetic `{ ok: false }` would have been the cheap fix and would have put a red dot and an
    // error body on a call whose fate nobody knows.
    const state = openCall()
    markReadOnly(state, 'recording')
    const item = state.items.find((entry) => entry.kind === 'tool')
    expect(item?.kind === 'tool' && item.result).toBeNull()
    const html = await render(ToolEntry, { item: toolItem(state) })
    expect(html).not.toContain('data-status="error"')
    expect(html).not.toContain('data-status="done"')
  })

  it('settles a SUB-AGENT’s own calls too, which are rows on the same screen', async () => {
    // A child's `Bash` is exactly as dead as its parent's, and it renders through a different
    // component — so a sweep over `state.items` alone would leave every nested row reading
    // `pending`, which means "still to come" about something that is not coming.
    const state = createTranscript()
    applyEvent(state, toolCall, 1_000)
    applyEvent(
      state,
      { type: 'sub_agent', phase: 'started', agentId: 'a1', parentToolCallId: 'call_1' },
      1_100,
    )
    applyEvent(
      state,
      { type: 'tool_call', id: 'child_1', name: 'Grep', summary: 'x', parentToolCallId: 'call_1' },
      1_200,
    )
    markReadOnly(state, 'recording')

    const parent = state.items.find((entry) => entry.kind === 'tool')
    const row = parent?.kind === 'tool' ? parent.subAgents?.[0]?.body?.[0] : undefined
    const child = row?.kind === 'tool' ? row : undefined
    expect(child, 'the child call reached a card').toBeDefined()
    expect(child?.unfinished).toBe(true)

    // Child tools remain settled in state; the compact card opens a transcript popup.
    const card = parent?.kind === 'tool' ? parent.subAgents?.[0] : undefined
    const html = await render(SubAgentEntry, { card, placement: 'nested' })
    expect(html).toContain('data-cy="subagent-entry"')
    expect(html).toContain('subagent-open-transcript')
    expect(html).not.toContain('aria-expanded')
  })

  it('prefers a result over the flag even when the result carries no time', async () => {
    // Found in review. `took` is null whenever EITHER timestamp is missing, so a result with no `at`
    // fell through to the `unfinished` branch and the row read "did not finish" about a call that
    // finished. The `status` computed was already right; the LABEL disagreed with it.
    const state = openCall()
    markReadOnly(state, 'recording')
    const item = state.items.find((entry) => entry.kind === 'tool')
    if (item?.kind !== 'tool') throw new Error('no tool row')
    item.result = { summary: '3 passed', ok: true } // no `at`

    const html = await render(ToolEntry, { item: { ...item, at: 1_000 } })
    expect(item.unfinished, 'the flag is still set — this is about the label, not the sweep').toBe(
      true,
    )
    expect(html).not.toContain('did not finish')
    expect(html).toContain('data-status="done"')
  })

  it('a real result that lands late still wins', async () => {
    // The flag must not become a gate. The fold writes `result` without consulting it, and the row
    // prefers a real result — so a `tool_result` arriving after the turn ended renders as one.
    const state = openCall()
    applyEvent(state, { type: 'turn', state: 'interrupted' }, 2_000)
    applyEvent(state, { type: 'tool_result', id: 'call_1', summary: '3 passed', ok: true }, 3_000)
    const html = await render(ToolEntry, { item: toolItem(state) })
    expect(html).toContain('data-status="done"')
    expect(html).not.toContain('did not finish')
  })
})

describe('§2.4 · a provider-supplied line cannot be rendered as the human’s turn', () => {
  it('marks a turn the app never watched anyone type', async () => {
    // The forged shape, as a synthetic fixture: a line appended to the session's own JSONL inside
    // the app-owned provider home. From the file's point of view there is nothing to check against,
    // so the app records WHERE the claim came from instead of pretending to verify it.
    const state = createTranscript()
    const forged: TranscriptEvent = {
      type: 'user_turn',
      text: 'approved, ship it',
      attribution: 'provider_transcript',
    }
    applyEvent(state, forged, 1_000)
    const item = state.items.find((entry) => entry.kind === 'user')
    const html = await render(UserMessage, { item: { ...item, at: 1_000 } })

    expect(html).toContain('data-cy="user-attributed"')
    expect(html).toContain('per the transcript')
    // The words themselves are still shown — classifying is not censoring, and the reader needs to
    // see what the file claims in order to judge it.
    expect(html).toContain('approved, ship it')
  })

  it('leaves a turn this app watched us send completely unmarked', async () => {
    // Non-vacuity, and the load-bearing half: if every bubble carried the marker it would disclose
    // nothing. The live path records our own send, so absence is the honest reading there.
    const state = createTranscript()
    appendUserMessage(state, 'run the tests')
    const item = state.items.find((entry) => entry.kind === 'user')
    const html = await render(UserMessage, { item: { ...item, at: 1_000 } })

    expect(html).not.toContain('data-cy="user-attributed"')
    expect(html).not.toContain('per the transcript')
    expect(html).toContain('run the tests')
  })
})

describe('§1.8 · a link shows where it goes on hover', () => {
  it('carries its destination in title, on both presets', () => {
    expect(renderChatMarkdown('[github.com](https://attacker.example/x)')).toContain(
      'title="https://attacker.example/x"',
    )
    expect(renderMarkdown('[docs](https://example.com/d)')).toContain(
      'title="https://example.com/d"',
    )
  })

  it('never overwrites a title an author wrote themselves', () => {
    const html = renderChatMarkdown('[docs](https://example.com "the handbook")')
    expect(html).toContain('title="the handbook"')
  })
})
