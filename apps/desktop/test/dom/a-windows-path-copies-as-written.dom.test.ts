import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import MarkdownWords from '../../src/renderer/src/components/MarkdownWords.vue'
import { useMessagePaths } from '../../src/renderer/src/composables/useMessagePaths'
import type { MessagePath, MessagePathTarget } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * A Windows path in an agent's prose can lose a backslash to markdown's escape before `_`, `[`,
 * `]`, `` ` `` or a second `\`. The words show as markdown reads them; Copy and Open take the path
 * as the agent wrote it.
 */

/** As the agent wrote it, then as it is shown. */
const CASES = [
  ['C:\\proj\\_old\\notes.md', 'C:\\proj_old\\notes.md'],
  ['C:\\proj\\[draft\\notes.md', 'C:\\proj[draft\\notes.md'],
  ['C:\\proj\\]draft\\notes.md', 'C:\\proj]draft\\notes.md'],
  ['C:\\proj\\`tick\\notes.md', 'C:\\proj`tick\\notes.md'],
  ['C:\\data\\\\cache\\notes.md', 'C:\\data\\cache\\notes.md'],
] as const
const WRITTEN = CASES.map(([written]) => written)

/** Escapes that are markdown's own around a path: the path is still asked and marked as shown. */
const ESCAPED_AROUND = [
  ['Saved /Users/me/project/my\\_notes.md just now.', '/Users/me/project/my_notes.md'],
  ['See \\[/tmp/notes.md\\] for details.', '/tmp/notes.md'],
  ['See \\[C:\\work\\notes.md\\] for details.', 'C:\\work\\notes.md'],
] as const

afterEach(unmountAll)

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve()
    await nextTick()
  }
}

/** One reply, with a main that finds only the paths as written and resolves each to itself. */
async function reply(text: string): Promise<{ view: Mounted; opened: MessagePathTarget[] }> {
  const opened: MessagePathTarget[] = []
  const exists = new Set<string>([...WRITTEN, ...ESCAPED_AROUND.map(([, path]) => path)])
  const calls = {
    resolve: async (ask: { texts: readonly string[] }): Promise<MessagePath[]> =>
      ask.texts.map((one) =>
        exists.has(one)
          ? ({
              text: one,
              found: true,
              absolute: one,
              name: 'notes.md',
              kind: 'file',
              opens: true,
            } as MessagePath)
          : { text: one, found: false },
      ),
    reveal: async () => ({ ok: true as const, path: '' }),
    open: async (target: MessagePathTarget) => {
      opened.push(target)
      return { ok: true as const, did: 'opened' as const }
    },
  }
  const Holder = defineComponent({
    setup() {
      const paths = useMessagePaths(
        () => 'sess_1',
        () => calls as never,
      )
      return () => h(MarkdownWords, { text, paths: paths.value, 'data-cy': 'words' })
    },
  })
  const view = mount(Holder, {})
  await settle()
  return { view, opened }
}

describe('a Windows path whose backslash the shown words drop', () => {
  it('Copy and Open take the path as written, and the words show as before', async () => {
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      const text = WRITTEN.map((written) => `Saved ${written} just now.`).join('\n\n')
      const { view, opened } = await reply(text)
      const opens = view.all('message-path') as HTMLButtonElement[]
      expect(opens.map((button) => button.dataset.messagePath)).toEqual(WRITTEN)
      expect([...view.q('words').querySelectorAll('p')].map((one) => one.textContent)).toEqual(
        CASES.map(([, shown]) => `Saved ${shown} just now.`),
      )
      expect(view.all('message-path-text').map((one) => one.textContent)).toEqual(
        CASES.map(([, shown]) => shown),
      )
      for (const open of opens) {
        const copy = open.previousElementSibling as HTMLButtonElement
        expect(copy.dataset.cy).toBe('message-path-copy')
        copy.click()
        open.click()
        await settle()
      }
      expect(copied.mock.calls.map(([one]) => one)).toEqual(WRITTEN)
      expect(opened.map((one) => one.text)).toEqual(WRITTEN)
    } finally {
      copied.mockRestore()
    }
  })

  it("a path whose escapes are markdown's own keeps its controls, as shown", async () => {
    const { view } = await reply(ESCAPED_AROUND.map(([text]) => text).join('\n\n'))
    const paths = ESCAPED_AROUND.map(([, path]) => path)
    const opens = view.all('message-path') as HTMLButtonElement[]
    expect(opens.map((one) => one.dataset.messagePath)).toEqual(paths)
    expect(view.all('message-path-text').map((one) => one.textContent)).toEqual(paths)
  })
})
