import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import ToolAnswerViewer from '../../src/renderer/src/components/ToolAnswerViewer.vue'
import ToolEntry from '../../src/renderer/src/components/ToolEntry.vue'
import { useClientMessagePaths } from '../../src/renderer/src/composables/useMessagePaths'
import type { MessagePath, MessagePathAsk, ToolAnswer } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * A finished command's answer is what the command printed. Its live output is drawn as printed,
 * so the answer that replaces it must not change a character, and copying it gives those lines.
 */

afterEach(() => {
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
})

const PRINTED = [
  '--- a/notes.md',
  '+++ b/notes.md',
  '@@ -1,3 +1,3 @@',
  '# Fictional notes',
  '-old line',
  '+new line',
  '    indented *star* and a_b_c',
].join('\n')

function command(summary: string, ok = true): Mounted {
  const item = {
    kind: 'tool' as const,
    id: 'c1',
    callId: 'toolu_cmd',
    name: 'Bash',
    summary: 'git diff notes.md',
    run: { kind: 'command' as const, input: 'git diff notes.md' },
    at: 1,
    result: { summary, ok },
  }
  return mount(ToolEntry, { item }, { width: 760, height: 600 })
}

async function opened(m: Mounted): Promise<HTMLElement> {
  m.q('tool-toggle-c1').click()
  await nextTick()
  return m.q('tool-output')
}

function copiedFrom(element: HTMLElement): string {
  const selection = window.getSelection()!
  selection.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.addRange(range)
  const text = selection.toString()
  selection.removeAllRanges()
  return text
}

describe('a command’s answer', () => {
  it('shows every line as the command printed it', async () => {
    const m = command(PRINTED)
    const output = await opened(m)
    expect(output.innerText.trimEnd()).toBe(PRINTED)
  })

  it('copies as the command printed it', async () => {
    const m = command(PRINTED)
    const output = await opened(m)
    expect(copiedFrom(output).trimEnd()).toBe(PRINTED)
  })

  it('keeps a failed command’s answer as printed too', async () => {
    const failed = 'error: pathspec\n-  missing.txt\n* did not match'
    const m = command(failed, false)
    const output = await opened(m)
    expect(output.innerText.trimEnd()).toBe(failed)
  })

  it('still formats a tool’s written answer that is not a command', async () => {
    const item = {
      kind: 'tool' as const,
      id: 'c2',
      callId: 'toolu_words',
      name: 'mcp__fictional__list_projects',
      summary: '{}',
      at: 1,
      result: { summary: '**Six** fictional projects', ok: true },
    }
    const m = mount(ToolEntry, { item }, { width: 760, height: 600 })
    m.q('tool-toggle-c2').click()
    await nextTick()
    expect(m.q('tool-output').querySelector('strong')?.textContent).toBe('Six')
  })
})

describe('a command’s whole answer, read in the panel', () => {
  const call = {
    kind: 'tool' as const,
    id: 'c3',
    callId: 'toolu_cmd_whole',
    name: 'Bash',
    summary: 'git diff notes.md',
    run: { kind: 'command' as const, input: 'git diff notes.md' },
    at: 1,
    result: { summary: '--- a/notes.md', ok: true },
  }
  const JSON_PRINTED = '{"fictional":[1,2]}'

  function panel(answer: ToolAnswer | null, shortForm: string | null = null): Mounted {
    return mount(
      ToolAnswerViewer,
      { name: 'Bash', answer, canAsk: true, call, shortForm },
      { width: 1200, height: 900 },
    )
  }

  it('shows the readable view as printed', () => {
    const m = panel({ parts: [{ text: PRINTED, dropped: 0 }], partsDropped: 0 })
    expect(m.q('tool-answer-body-0').innerText.trimEnd()).toBe(PRINTED)
  })

  it('does not reformat what a command printed as JSON', () => {
    const m = panel({ parts: [{ text: JSON_PRINTED, dropped: 0 }], partsDropped: 0 })
    expect(m.q('tool-answer-body-0').innerText.trimEnd()).toBe(JSON_PRINTED)
  })

  it('shows the kept short form as printed when the whole answer is gone', () => {
    const m = panel(null, PRINTED)
    expect(m.q('tool-answer-short-form').innerText).toContain(PRINTED)
  })

  it('forgets a failed path press when the reader switches to Raw and back', async () => {
    ;(window as unknown as { api?: unknown }).api = {
      runtime: {
        resolveMessagePaths: async (ask: MessagePathAsk): Promise<MessagePath[]> =>
          ask.texts.map(
            (text) =>
              ({
                text,
                found: true,
                absolute: `/fictional/work/${text}`,
                name: text.split('/').at(-1),
                kind: 'file',
                opens: true,
              }) as MessagePath,
          ),
        revealMessagePath: async () => ({ ok: true, path: '/fictional/work' }),
      },
    }
    const refused = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'))
    try {
      const Holder = defineComponent({
        setup() {
          const paths = useClientMessagePaths(() => 'sess_fictional')
          return () =>
            h(ToolAnswerViewer, {
              name: 'Bash',
              answer: { parts: [{ text: 'wrote notes/report.md', dropped: 0 }], partsDropped: 0 },
              canAsk: true,
              call,
              paths: paths.value,
            })
        },
      })
      const m = mount(Holder, {}, { width: 1200, height: 900 })
      const copy = (): HTMLElement | null =>
        m.q('tool-answer-body-0').querySelector<HTMLElement>('[data-cy="message-path-copy"]')
      await expect.poll(copy).not.toBeNull()
      copy()!.click()
      await expect.poll(() => m.all('message-path-failure').length).toBe(1)

      m.q('tool-answer-view-raw').click()
      await nextTick()
      m.q('tool-answer-view-readable').click()
      await nextTick()
      expect(m.all('message-path-failure')).toHaveLength(0)
    } finally {
      refused.mockRestore()
    }
  })
})
