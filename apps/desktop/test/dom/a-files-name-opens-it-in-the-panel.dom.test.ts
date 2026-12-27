import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import type { OpenMessagePathResult } from '../../src/shared/runtime-ipc'
import { mount, paneProps, record, unmountAll } from './harness'
import { controlFor, HERE, installMain, said, settle, textOf } from './message-path-world'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

const REPORT = 'projects/x/report.md'

/** The pane, whose agent names `text`, and a popup over it while `popup` is set. */
async function pane(text: string, opened: OpenMessagePathResult) {
  const main = installMain({ opened })
  const read = vi.fn(async (resourceId: string) => ({
    ok: true as const,
    resourceId,
    name: 'report.md',
    path: `${HERE}/${text}`,
    form: 'markdown' as const,
    text: 'What the report says',
    bytes: 20,
  }))
  const props = paneProps({ record: record([said(`See ${text}.`)]), onReadResource: read })
  const popup = ref(false)
  const Screen = () => [
    h(ConversationPane, props),
    popup.value ? h(OverlayHost, { label: 'A popup' }) : null,
  ]
  const view = mount(Screen, {}, { width: 1200, height: 800 })
  await settle()
  const open = controlFor(view, text)!
  const press = async (control: HTMLElement) => {
    control.click()
    await settle()
  }
  const shown = () => view.all('panel-preview').map((one) => one.textContent)
  return { main, view, read, popup, open, name: textOf(open), press, shown }
}

it('shows a file in the panel from its name, and Open still opens the file itself', async () => {
  const { main, open, name, press, shown } = await pane(REPORT, {
    ok: true,
    did: 'panel',
    resourceId: 'doc_1',
  })
  await press(name)
  await expect.poll(shown).toEqual([expect.stringContaining('What the report says')])
  expect(main.opens.at(-1)).toMatchObject({ text: REPORT, panel: true })
  // The two differ, so each is a stop of its own for the keyboard.
  expect([open.tabIndex, open.hasAttribute('aria-hidden')]).toEqual([0, false])
  await press(open)
  expect(main.opens.at(-1)).not.toHaveProperty('panel')
})

it('leaves a file the panel has no preview of to its own app, with one stop for both', async () => {
  const { main, open, name, press, read, shown } = await pane('projects/x/plan.docx', {
    ok: true,
    did: 'opened',
  })
  expect([open.tabIndex, open.getAttribute('aria-hidden')]).toEqual([-1, 'true'])
  await press(name)
  expect(main.opens).toHaveLength(1)
  expect(read).not.toHaveBeenCalled()
  expect(shown()).toEqual([])
})

it('does what Open does while a popup covers the panel', async () => {
  const { main, view, name, press, popup, shown } = await pane(REPORT, {
    ok: true,
    did: 'kept',
    resourceId: 'res_1',
  })
  popup.value = true
  await settle()
  await press(name)
  expect(main.opens).toEqual([{ sessionId: 'sess_1', text: REPORT }])
  expect(shown()).toEqual([])
  expect(view.q('message-path-failure').textContent?.trim()).toBe(
    'Copy saved. Find it in Graph, under Attachments.',
  )
  popup.value = false
  await settle()
  await press(name)
  expect(main.opens.at(-1)).toMatchObject({ panel: true })
  await expect.poll(shown).toHaveLength(1)
  expect(view.all('message-path-failure')).toHaveLength(0)
})
