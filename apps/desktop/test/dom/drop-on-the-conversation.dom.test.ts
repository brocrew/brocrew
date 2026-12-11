import type { HandedPath } from '../../src/shared/attachment-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { createAttachmentBook } from '../../src/renderer/src/lib/drafts'
import type { DroppedPathVerdict } from '../../src/shared/runtime-ipc'
import { mount, paneProps, record, unmountAll, type Mounted } from './harness'

/**
 * A file dropped anywhere on the conversation waits as a chip in the conversation's message, as one
 * dropped on the message box does. The synthesised `File`s have no path of their own, so the
 * preload bridge is stubbed, as in `drop-to-attach.dom.test.ts`.
 */
const DRAFT = 'session:alpha'
let book = createAttachmentBook()
const paths = new Map<string, string>()
const asked: string[][] = []

function installBridge(): void {
  paths.clear()
  asked.length = 0
  ;(window as unknown as { api: unknown }).api = {
    pathForDroppedFile: (each: File): string => paths.get(each.name) ?? '',
    handDroppedPaths: async (input: { paths: string[] }) => {
      asked.push(input.paths)
      return input.paths.map((path): DroppedPathVerdict => ({
        handed: { path, kind: 'file', outsideCwd: false },
      }))
    },
  }
}

function pane(): Mounted {
  book = createAttachmentBook()
  installBridge()
  return mount(
    ConversationPane,
    paneProps({
      record: record([{ type: 'assistant_message', text: 'Done.' } as never]),
      handing: book.handing(DRAFT),
    }),
    { width: 900, height: 700 },
  )
}

function carrying(name: string, path: string): DataTransfer {
  paths.set(name, path)
  const data = new DataTransfer()
  data.effectAllowed = 'all'
  data.items.add(new File(['—'], name, { type: 'text/plain' }))
  return data
}

function drag(
  target: Element,
  kind: 'dragenter' | 'dragover' | 'dragleave' | 'drop',
  data: DataTransfer,
) {
  const event = new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data })
  target.dispatchEvent(event)
  return event
}

async function dropOn(target: Element, data: DataTransfer): Promise<void> {
  drag(target, 'dragenter', data)
  drag(target, 'dragover', data)
  drag(target, 'drop', data)
  for (let i = 0; i < 4; i += 1) await nextTick()
}

const staged = (): HandedPath[] => book.read(DRAFT)

afterEach(() => {
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
})

describe('a file dropped on the conversation', () => {
  it('attaches to the message when it lands on the transcript', async () => {
    const view = pane()
    await dropOn(view.q('transcript'), carrying('notes.md', '/work/alpha/notes.md'))
    expect(staged().map((one) => one.path)).toEqual(['/work/alpha/notes.md'])
  })

  it('still attaches once when it lands on the message box', async () => {
    const view = pane()
    await dropOn(
      view.q('composer-band').querySelector('form')!,
      carrying('a.md', '/work/alpha/a.md'),
    )
    expect(staged().map((one) => one.path)).toEqual(['/work/alpha/a.md'])
    expect(asked).toEqual([['/work/alpha/a.md']])
  })

  it('stays on the message box’s own count when the drag moves from the transcript into the box', async () => {
    const view = pane()
    const data = carrying('c.md', '/work/alpha/c.md')
    const box = view.q('composer-band').querySelector('form')!
    drag(view.q('transcript'), 'dragenter', data)
    drag(box, 'dragenter', data)
    drag(view.q('transcript'), 'dragleave', data)
    await nextTick()
    expect(view.host.querySelector('[data-cy="composer-drop-target"]')).not.toBeNull()
    drag(box, 'dragleave', data)
    await nextTick()
    expect(view.host.querySelector('[data-cy="composer-drop-target"]')).toBeNull()
  })
})

describe('the drop look over the whole conversation', () => {
  const look = (view: Mounted) => view.host.querySelector('[data-cy="conversation-drop-target"]')
  const boxLook = (view: Mounted) => view.host.querySelector('[data-cy="composer-drop-target"]')

  it('shows over the conversation, with the box’s words, and the box stays plain', async () => {
    const view = pane()
    expect(look(view)).toBeNull()
    drag(view.q('transcript'), 'dragenter', carrying('d.md', '/work/alpha/d.md'))
    await nextTick()
    expect(look(view)?.textContent?.trim()).toBe(
      'Drop to attach — the agent reads it, BroCrew does not',
    )
    expect(boxLook(view)).toBeNull()
  })

  it('shows on the box alone while the drag is over the box, and clears on leave', async () => {
    const view = pane()
    const data = carrying('e.md', '/work/alpha/e.md')
    const box = view.q('composer-band').querySelector('form')!
    drag(box, 'dragenter', data)
    await nextTick()
    expect(boxLook(view)).not.toBeNull()
    expect(look(view)).toBeNull()
    drag(box, 'dragleave', data)
    await nextTick()
    expect(boxLook(view)).toBeNull()
  })

  it('moves between the conversation and the box with the drag', async () => {
    const view = pane()
    const data = carrying('i.md', '/work/alpha/i.md')
    const box = view.q('composer-band').querySelector('form')!
    drag(view.q('transcript'), 'dragenter', data)
    drag(box, 'dragenter', data)
    drag(view.q('transcript'), 'dragleave', data)
    await nextTick()
    expect(boxLook(view)).not.toBeNull()
    expect(look(view)).toBeNull()
    drag(view.q('transcript'), 'dragenter', data)
    drag(box, 'dragleave', data)
    await nextTick()
    expect(look(view)).not.toBeNull()
    expect(boxLook(view)).toBeNull()
  })

  it('clears when the drag leaves the conversation', async () => {
    const view = pane()
    const data = carrying('g.md', '/work/alpha/g.md')
    drag(view.q('transcript'), 'dragenter', data)
    await nextTick()
    drag(view.q('transcript'), 'dragleave', data)
    await nextTick()
    expect(look(view)).toBeNull()
  })

  it('clears on drop', async () => {
    const view = pane()
    await dropOn(view.q('transcript'), carrying('f.md', '/work/alpha/f.md'))
    expect(look(view)).toBeNull()
    expect(boxLook(view)).toBeNull()
  })
})
