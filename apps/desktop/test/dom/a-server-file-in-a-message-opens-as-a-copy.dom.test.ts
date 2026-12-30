import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { useClientMessagePaths } from '../../src/renderer/src/composables/useMessagePaths'
import type {
  MessagePath,
  MessagePathAsk,
  OpenMessagePathResult,
} from '../../src/shared/runtime-ipc'
import { mount, record, unmountAll } from './harness'
import { said, settle } from './message-path-world'

const PATH = 'reports/checkout.md'
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

/** A message of a conversation on a server that names one file there. */
async function shown(
  pressed: OpenMessagePathResult | Promise<OpenMessagePathResult>,
  kind: 'file' | 'folder' = 'file',
) {
  const path = kind === 'folder' ? '/srv/shop/project/' : PATH
  const away = ref(false)
  const reachable = ref(true)
  const opened: string[] = []
  let asks = 0
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      runtime: {
        resolveMessagePaths: async ({
          texts,
          includeFolderSize,
        }: MessagePathAsk): Promise<MessagePath[]> => {
          asks += 1
          if (!reachable.value) throw new Error('The server did not answer.')
          return texts.map((text) => ({
            text,
            found: true,
            absolute: `/srv/shop/${text}`,
            name: 'checkout.md',
            kind,
            ...(includeFolderSize ? { folderSize: { files: 42, bytes: 2048 } } : {}),
            opens: false,
            onServer: true,
          }))
        },
        openMessagePath: async () => pressed,
      },
    },
  })
  const { items } = record([said(`I wrote it down in ${path}.`)]).transcript
  const Holder = defineComponent({
    setup() {
      const paths = useClientMessagePaths(
        () => 'sess_1',
        () => true,
        {
          away: () => away.value,
          panel: () => ({
            open: (id) => opened.push(id),
            pressed: () => () => true,
            inSight: () => true,
          }),
        },
      )
      return () => h(TranscriptView, { items, who: 'BroBot', paths: paths.value })
    },
  })
  const start = () => mount(Holder, {}, { width: 1000, height: 700 })
  return { start, away, reachable, opened, asks: () => asks }
}

it('offers its path to copy and the file as a copy, and opens what was kept', async () => {
  const { start, opened } = await shown({ ok: true, did: 'kept', resourceId: 'res_1' })
  const view = start()
  await settle()
  expect(view.q('message-path-copy').getAttribute('data-message-path-copy')).toBe(
    `/srv/shop/${PATH}`,
  )
  const open = view.q('message-path')
  expect(open.title).toBe('Open a copy')
  open.click()
  await settle()
  expect(opened).toEqual(['res_1'])
  // Its name does the same, so Open is no stop of its own.
  expect([open.tabIndex, open.getAttribute('aria-hidden')]).toEqual([-1, 'true'])
  view.q('message-path-text').click()
  await settle()
  expect(opened).toEqual(['res_1', 'res_1'])
})

it('says why it could not be copied', async () => {
  const why = 'Could not copy /srv/shop/reports/checkout.md from the server: Connection closed'
  const { start, opened } = await shown({ ok: false, reason: 'failed', why })
  const view = start()
  await settle()
  view.q('message-path').click()
  await settle()
  expect(view.host.textContent).toContain(why)
  expect(opened).toEqual([])
})

it('stays plain while the server is away, and gets its buttons once it is back', async () => {
  const { start, away, reachable, asks } = await shown({ ok: false, reason: 'gone' })
  reachable.value = false
  const view = start()
  await settle()
  expect(view.all('message-path')).toHaveLength(0)
  away.value = true
  await settle()
  expect(asks()).toBe(1)
  reachable.value = true
  away.value = false
  await settle()
  expect(view.all('message-path')).toHaveLength(1)
  expect(asks()).toBe(2)
})

it('shows the folder size before Open a copy and keeps the action available after an interruption', async () => {
  let finish!: (result: OpenMessagePathResult) => void
  const pending = new Promise<OpenMessagePathResult>((resolve) => {
    finish = resolve
  })
  const { start } = await shown(pending, 'folder')
  const view = start()
  await settle()
  expect(view.q('folder-copy-size').textContent).toBe('42 files · 2 KB')
  expect(view.q('message-path').textContent).toBe('Open a copy')
  view.q('message-path').click()
  await settle()
  expect(view.q('folder-copy-progress').textContent).toBe('Copying folder…')
  expect(view.q('message-path').hasAttribute('disabled')).toBe(true)
  finish({ ok: false, reason: 'failed', why: 'Connection closed' })
  await settle()
  expect(view.host.textContent).toContain('Connection lost. Try again.')
  expect(view.q('message-path').hasAttribute('disabled')).toBe(false)
})
