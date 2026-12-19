import { scrollLines as run, scrollMessage as message } from './scroll-lines'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import type { TranscriptItem } from '../../src/renderer/src/lib/transcript'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { mount, type Mounted } from './harness'

export interface Paged {
  view: Mounted
  box: () => HTMLElement
  rows: () => HTMLElement[]
  /** Press the real control, and wait for the composable's own two ticks. */
  press: () => Promise<void>
  /** A live message arrives at the end, as one really does. */
  append: () => Promise<void>
  /** How many times `load` was called — a guard against a button that does nothing. */
  loads: () => number
}

/**
 * A transcript over `held` entries, whose `load` prepends `insert` older ones and releases
 * `release` from the newest end — the two halves of one `prependPage`, in one patch.
 */
export function paged(options: {
  held: RuntimeEventMessage[]
  insert: number
  release: number
  height?: number
}): Paged {
  const entries = ref<RuntimeEventMessage[]>(options.held)
  const items = ref<TranscriptItem[]>(foldWindow(options.held).items)
  let loads = 0
  const load = async (): Promise<void> => {
    loads += 1
    const first = entries.value[0]!.ordinal
    const older = run(first - options.insert, options.insert)
    const kept = entries.value.slice(0, entries.value.length - options.release)
    entries.value = [...older, ...kept]
    items.value = foldWindow(entries.value).items
  }
  const Host = defineComponent({
    name: 'PagedHost',
    setup() {
      return () =>
        h(TranscriptView as Component, {
          items: items.value,

          hasOlder: true,
          turnAligned: true,
          loadOlder: load,
        })
    },
  })
  const view = mount(Host, {}, { width: 900, height: options.height ?? 600 })
  const box = (): HTMLElement => view.q('transcript')
  return {
    view,
    box,
    rows: () => [...box().querySelectorAll<HTMLElement>('.entry[data-ordinal]')],
    press: async () => {
      view.q('load-older').click()
      await nextTick()
      await nextTick()
      await nextTick()
    },
    append: async () => {
      const last = entries.value[entries.value.length - 1]!.ordinal
      entries.value = [...entries.value, message(last + 1)]
      items.value = foldWindow(entries.value).items
      await nextTick()
      await nextTick()
    },
    loads: () => loads,
  }
}
