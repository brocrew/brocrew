import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { settleTicks } from '../helpers/test-timing'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { useClientMessagePaths } from '../../src/renderer/src/composables/useMessagePaths'
import { fileManagerWord } from '../../src/renderer/src/lib/message-paths'
import type {
  MessagePath,
  MessagePathAsk,
  MessagePathTarget,
  OpenMessagePathResult,
  RevealResult,
} from '../../src/shared/runtime-ipc'
import { mount, record, type Mounted } from './harness'

/** A fake main for the paths a message names, and a transcript that asks it. */

export const HERE = '/Users/someone/work'
export const FILE_MANAGER = fileManagerWord(navigator.platform)

export const said = (text: string): TranscriptEvent =>
  ({ type: 'assistant_message', text }) as never
export const typed = (text: string): TranscriptEvent => ({ type: 'user_turn', text }) as never

/** What main would answer: a file under the working folder, unless the text is listed as missing. */
export function found(text: string, over: Partial<MessagePath> = {}): MessagePath {
  return {
    text,
    found: true,
    absolute: /^(\/|[A-Za-z]:)/.test(text) ? text : `${HERE}/${text.replace(/^\.\//, '')}`,
    name: text.split(/[\\/]/).filter(Boolean).at(-1) ?? text,
    kind: text.endsWith('/') ? 'folder' : 'file',
    opens: /\.(md|txt|pdf)$/.test(text),
    ...over,
  } as MessagePath
}

interface FakeMain {
  asks: MessagePathAsk[]
  opens: MessagePathTarget[]
  reveals: MessagePathTarget[]
}

export function installMain(
  options: {
    /** Read at each ask, so a test can make the file later. */
    missing?: readonly string[]
    existing?: readonly string[]
    opened?: OpenMessagePathResult
    revealed?: RevealResult
    resolved?: Readonly<Record<string, string>>
    /** Holds every answer until this resolves. */
    held?: Promise<void>
  } = {},
): FakeMain {
  const main: FakeMain = { asks: [], opens: [], reveals: [] }
  const existing = options.existing ? new Set(options.existing) : null
  ;(window as unknown as { api?: unknown }).api = {
    runtime: {
      resolveMessagePaths: async (ask: MessagePathAsk): Promise<MessagePath[]> => {
        main.asks.push(ask)
        await options.held
        return ask.texts.map((text) =>
          options.missing?.includes(text) || (existing !== null && !existing.has(text))
            ? { text, found: false }
            : found(text, options.resolved?.[text] ? { absolute: options.resolved[text] } : {}),
        )
      },
      openMessagePath: async (target: MessagePathTarget): Promise<OpenMessagePathResult> => {
        main.opens.push(target)
        return options.opened ?? { ok: true, did: 'opened' }
      },
      revealMessagePath: async (target: MessagePathTarget): Promise<RevealResult> => {
        main.reveals.push(target)
        return options.revealed ?? { ok: true, path: `${HERE}/${target.text}` }
      },
    },
  }
  return main
}

export const settle = (): Promise<void> => settleTicks(nextTick, { rounds: 6, microtask: true })

/** Re-renders every message: the heading of an agent's reply is a prop of each one. */
export const tick = ref(0)

/** A transcript with this window's paths, as `ConversationPane` hands them, and a button before it. */
export async function transcript(events: TranscriptEvent[]): Promise<{
  view: Mounted
  add(event: TranscriptEvent): Promise<void>
}> {
  const seen = [...events]
  const items = shallowRef(record(seen).transcript.items)
  const Holder = defineComponent({
    setup() {
      const paths = useClientMessagePaths(() => 'sess_1')
      return () =>
        h('div', { style: 'display: grid; width: 100%' }, [
          h('button', { type: 'button', 'data-cy': 'before' }, 'before'),
          h(TranscriptView, {
            items: items.value,

            who: `Agent ${tick.value}`,
            paths: paths.value,
          }),
        ])
    },
  })
  const view = mount(Holder, {}, { width: 1000, height: 700 })
  await settle()
  return {
    view,
    async add(event) {
      seen.push(event)
      items.value = record(seen).transcript.items
      await settle()
    },
  }
}

export const controls = (view: Mounted): HTMLButtonElement[] =>
  view.all('message-path') as HTMLButtonElement[]
export const controlFor = (view: Mounted, text: string): HTMLButtonElement | undefined =>
  controls(view).find((button) => button.dataset.messagePath === text)
/** The drawn path beside an Open control: plain text, never a control itself. */
export const textOf = (control: HTMLElement): HTMLElement =>
  control
    .closest('.message-path')!
    .querySelector<HTMLElement>('.message-path-text, .message-path-label')!
export const textFor = (view: Mounted, text: string): HTMLElement | undefined => {
  const control = controlFor(view, text)
  return control ? textOf(control) : undefined
}
export const copyFor = (view: Mounted, text: string): HTMLButtonElement =>
  controlFor(view, text)!
    .closest('.message-path')!
    .querySelector<HTMLButtonElement>('[data-cy="message-path-copy"]')!
