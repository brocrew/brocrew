import { afterEach, expect, it, vi } from 'vitest'
import { h, ref, shallowRef } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import type { OpenMessagePathResult } from '../../src/shared/runtime-ipc'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { castTheWork } from './cast-reading'
import { mount, paneProps, record, unmountAll } from './harness'
import { controlFor, HERE, installMain, said, settle, textOf } from './message-path-world'

afterEach(() => {
  unmountAll()
  screenFacts().update({ reading: null })
  Reflect.deleteProperty(window, 'api')
})

const REPORT = 'projects/x/report.md'

/** The pane, whose agent names `text`, and a popup over it while `popup` is set. */
async function pane(
  text: string,
  opened: OpenMessagePathResult,
  more: Record<string, unknown> = {},
) {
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
  const shownNow = shallowRef(record([said(`See ${text}.`)]))
  const props = paneProps({ onReadResource: read, ...more })
  const popup = ref(false)
  const Screen = () => [
    h(ConversationPane, { ...props, record: shownNow.value }),
    popup.value ? h(OverlayHost, { label: 'A popup' }) : null,
  ]
  const view = mount(Screen, {}, { width: 1200, height: 800 })
  await settle()
  const open = controlFor(view, text.split(' and ')[0]!)!
  const press = async (control: HTMLElement) => {
    control.click()
    await settle()
  }
  const shown = () => view.all('panel-preview').map((one) => one.textContent)
  return { main, view, read, popup, shownNow, open, name: textOf(open), press, shown }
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

it.each(['a message', 'the side panel'])(
  'a late answer to a name in %s opens nothing in the conversation the person has gone to',
  async (where) => {
    const there: OpenMessagePathResult = { ok: true, did: 'panel', resourceId: 'doc_1' }
    castTheWork({
      took: [
        {
          piece: 'work_one',
          label: 'W1.4',
          title: `Check ${REPORT} once more`,
          state: 'working',
          from: 'sess_giver',
          fromIdentity: 'pm',
          to: 'sess_1',
          toIdentity: 'worker',
          givenAt: Date.now(),
          endedAt: null,
        },
      ],
      at: Date.now(),
    })
    const { view, press, read, shown, shownNow } = await pane(REPORT, there, {
      drawerOpen: true,
      drawerTab: 'open',
    })
    await expect
      .poll(() => view.q('session-drawer').querySelector('[data-cy="message-path"]'))
      .not.toBeNull()
    const names = view.all('message-path').map(textOf)
    const name = names.find(
      (one) => !!one.closest('[data-cy="session-drawer"]') === (where === 'the side panel'),
    )!
    let answer!: (did: OpenMessagePathResult) => void
    const open = vi.fn(() => new Promise<OpenMessagePathResult>((done) => (answer = done)))
    Object.assign(window.api.runtime, { openMessagePath: open })
    await press(name)
    expect(open).toHaveBeenCalledTimes(1)
    shownNow.value = record([said('Another conversation.')], 'sess_2')
    await settle()
    answer(there)
    await settle()
    expect(read).not.toHaveBeenCalled()
    expect(shown()).toEqual([])
  },
)

/** Names in the pane whose answers come as they are given. */
async function slowly(texts: readonly string[]) {
  const world = await pane(texts.join(' and '), { ok: true, did: 'opened' })
  const answers = new Map<string, (did: OpenMessagePathResult) => void>()
  const openMessagePath = ({ text }: { text: string }) =>
    new Promise<OpenMessagePathResult>((done) => answers.set(text, done))
  Object.assign(window.api.runtime, { openMessagePath })
  return {
    ...world,
    pressName: (text: string) => world.press(textOf(controlFor(world.view, text)!)),
    async answer(
      text: string,
      did: OpenMessagePathResult = { ok: true, did: 'panel', resourceId: `doc_${text}` },
    ) {
      answers.get(text)!(did)
      await settle()
    },
  }
}

it('keeps the file pressed last, whichever is found first', async () => {
  const { answer, pressName, read, shown } = await slowly(['a/one.md', 'b/two.md'])
  await pressName('a/one.md')
  await pressName('b/two.md')
  await answer('b/two.md')
  await expect.poll(shown).toHaveLength(1)
  await answer('a/one.md')
  expect(read.mock.calls).toEqual([['doc_b/two.md']])
})

it('opens nothing found after the person has left, also not when they are back', async () => {
  const { answer, pressName, read, shown, shownNow } = await slowly(['a/one.md'])
  const here = shownNow.value
  await pressName('a/one.md')
  shownNow.value = record([said('Another conversation.')], 'sess_2')
  await settle()
  shownNow.value = here
  await settle()
  await answer('a/one.md')
  expect(read).not.toHaveBeenCalled()
  expect(shown()).toEqual([])
})

it('reads nothing once the pane itself is gone', async () => {
  const { answer, pressName, read } = await slowly(['a/one.md'])
  await pressName('a/one.md')
  unmountAll()
  await answer('a/one.md')
  expect(read).not.toHaveBeenCalled()
})

it('says nothing of an earlier name that is not found once a later one was pressed', async () => {
  const gone = { ok: false, reason: 'gone' } as const
  const { answer, pressName, shown, view } = await slowly(['a/one.md', 'b/two.md'])
  const said = () => view.all('message-path-failure').map((one) => one.textContent?.trim())
  await pressName('a/one.md')
  await pressName('b/two.md')
  await answer('b/two.md')
  await expect.poll(shown).toHaveLength(1)
  await answer('a/one.md', gone)
  expect(said()).toEqual([])

  await pressName('a/one.md')
  await pressName('b/two.md')
  await answer('b/two.md', gone)
  expect(said()).toEqual(['File not found. Ask the agent.'])
  await answer('a/one.md', { ok: true, did: 'opened' })
  expect(said()).toEqual(['File not found. Ask the agent.'])
})
