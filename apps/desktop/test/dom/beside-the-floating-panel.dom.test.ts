import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, paneProps, record, unmountAll, type Mounted } from './harness'

/**
 * In a narrow window the panel lies over the conversation. A press on the dimmed part beside it, or
 * Escape, closes the panel and does nothing else. Beside the conversation it is not in front.
 */

afterEach(async () => {
  unmountAll()
  await page.viewport(1200, 808)
})

async function paneAt(width: number, state: 'idle' | 'working', said: TranscriptEvent[] = []) {
  await page.viewport(width, 808)
  const stop = vi.fn()
  const send = vi.fn()
  const open = ref(true)
  const draft = ref('')
  const props = paneProps({
    record: record([{ type: 'status', state } as never, ...said]),
    onReadResource: async (resourceId: string): Promise<ResourceReading> => ({
      ok: true,
      form: 'markdown',
      resourceId,
      name: 'menu.md',
      path: '/fictional/menu.md',
      text: '# Weekend menu',
      bytes: 14,
    }),
  })
  const pane = ref<InstanceType<typeof ConversationPane> | null>(null)
  const Pane = defineComponent({
    setup: () => () =>
      h(ConversationPane, {
        ...props,
        ref: pane,
        drawerOpen: open.value,
        draft: draft.value,
        'onUpdate:draft': (text: string) => (draft.value = text),
        onToggleDrawer: () => (open.value = !open.value),
        onInterrupt: stop,
        onSend: send,
      } as never),
  })
  const m = mount(Pane, {}, { width, height: 700 })
  await nextTick()
  await nextTick()
  async function openAFile(): Promise<void> {
    void pane.value!.openResource(`res_${'a'.repeat(32)}`)
    await expect.poll(() => m.all('panel-preview').length).toBe(1)
    await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  }
  return { m, stop, send, openAFile }
}

const panels = (m: Mounted) => m.all('session-drawer').length

/** A real press on the middle of what `element` covers, whatever lies on top of it there. */
async function pressOver(element: HTMLElement): Promise<void> {
  const scrim = document.querySelector<HTMLElement>('[data-cy="drawer-scrim"]')!
  const [at, on] = [element.getBoundingClientRect(), scrim.getBoundingClientRect()]
  const position = { x: Math.min(at.left, on.right - 10) + 5 - on.left, y: at.top + 5 - on.top }
  expect(document.elementFromPoint(on.left + position.x, on.top + position.y)).toBe(scrim)
  await userEvent.click(scrim, { position })
}

describe('a press beside the floating panel', () => {
  it('closes it, and presses nothing underneath', async () => {
    const { m, stop } = await paneAt(800, 'working')
    expect(m.q('session-drawer').dataset.fit).toBe('overlay')
    const under = vi.fn()
    m.q('main-tab-conversation').closest('.pane-main')!.addEventListener('click', under)
    await pressOver(m.q('main-tab-conversation'))
    await expect.poll(() => panels(m)).toBe(0)
    expect(under).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
  })

  it('closes it together with a file open in it', async () => {
    const { m, openAFile } = await paneAt(800, 'working')
    await openAFile()
    await pressOver(m.q('main-tab-conversation'))
    await expect.poll(() => panels(m)).toBe(0)
  })

  it('keeps what was typed, and the caret in it', async () => {
    const { m } = await paneAt(1200, 'idle')
    const box = m.q('prompt-input') as HTMLTextAreaElement
    box.focus()
    await userEvent.keyboard('Rye, sliced')
    expect(box.value).toBe('Rye, sliced')
    m.host.style.width = '800px'
    await expect.poll(() => m.q('session-drawer').dataset.fit).toBe('overlay')
    await pressOver(m.q('main-tab-conversation'))
    await expect.poll(() => panels(m)).toBe(0)
    expect(box.value).toBe('Rye, sliced')
    expect(document.activeElement).toBe(box)
  })
})

describe('a panel that covers a draft on resize', () => {
  async function narrow(from = 'prompt-input') {
    const pane = await paneAt(1200, 'idle')
    const { m } = pane
    const box = m.q('prompt-input') as HTMLTextAreaElement
    box.focus()
    await userEvent.keyboard('Rye')
    expect(m.q('send-prompt')).not.toHaveProperty('disabled', true)
    m.q(from).focus()
    expect(document.activeElement).toBe(m.q(from))
    m.host.style.width = '800px'
    await expect.poll(() => m.q('session-drawer').dataset.fit).toBe('overlay')
    return { ...pane, box }
  }

  it.each([false, true])('skips the covered controls on Tab, shift %s', async (shift) => {
    const { m, box } = await narrow()
    expect(document.activeElement).toBe(box)
    await userEvent.tab({ shift })
    const target = shift
      ? m.q('toggle-session-panel')
      : m.q('drawer-tabs').querySelector('[aria-selected="true"]')
    expect(document.activeElement).toBe(target)
    for (const control of ['attach-path', 'send-prompt']) {
      m.q(control).focus()
      expect(document.activeElement).toBe(target)
    }
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => panels(m)).toBe(0)
    expect(box.value).toBe('Rye')
    box.focus()
    expect(document.activeElement).toBe(box)
  })

  it('never sends the draft from behind the panel', async () => {
    const { send, box } = await narrow()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(send).not.toHaveBeenCalled()
    expect(box.value).toBe('Rye')
  })

  it('moves off a button the panel now covers', async () => {
    const { m, send } = await narrow('send-prompt')
    expect(m.q('drawer-tabs').contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Enter}')
    expect(send).not.toHaveBeenCalled()
  })
})

describe('Escape with a file open beside the conversation', () => {
  it('leaves somebody who writes a message in the message box', async () => {
    const { m, openAFile } = await paneAt(1200, 'idle')
    await openAFile()
    const box = m.q('prompt-input') as HTMLTextAreaElement
    box.focus()
    await userEvent.keyboard('And then{Escape}')
    await expect.poll(() => m.all('panel-preview').length).toBe(0)
    await userEvent.keyboard(' we go on.')
    expect(box.value).toBe('And then we go on.')
    expect(m.all('panel-preview')).toHaveLength(0)
  })

  it('takes somebody in the file back to where it was opened from', async () => {
    const { m, openAFile } = await paneAt(1200, 'idle')
    m.q('attach-path').focus()
    await openAFile()
    expect(m.q('panel-preview').contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => m.all('panel-preview').length).toBe(0)
    await expect.poll(() => document.activeElement).toBe(m.q('attach-path'))
  })
})

it('gives the conversation its room back when the wide file is closed', async () => {
  const { m, openAFile } = await paneAt(1200, 'idle')
  const before = m.q('session-drawer').getBoundingClientRect().width
  await openAFile()
  m.q('drawer-whole').click()
  await expect.poll(() => m.q('session-drawer').getBoundingClientRect().width).toBe(1200)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('panel-preview').length).toBe(0)
  await expect.poll(() => m.q('session-drawer').getBoundingClientRect().width).toBe(before)
  expect(m.q('session-drawer').dataset.fit).toBe('docked')
})

it('brings the conversation back when a row in the wide panel shows something there', async () => {
  const asked = {
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action: 'Run a command',
    detail: 'bake --rye',
    scope: {
      cwd: '/fictional/bakery',
      paths: [],
      networkHosts: [],
      persistence: 'session',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'],
      underDisclosed: false,
    },
  }
  const later = Array.from({ length: 40 }, (_, at) => ({
    type: 'assistant_message',
    text: `Loaf ${String(at)} is in the oven.`,
  }))
  const { m } = await paneAt(1200, 'working', [asked, ...later] as never)
  const before = m.q('session-drawer').getBoundingClientRect().width
  m.q('drawer-whole').click()
  await expect.poll(() => m.q('session-drawer').getBoundingClientRect().width).toBe(1200)
  const row = m.q('panel-permissions').querySelector<HTMLElement>('[data-cy="panel-row"]')!
  await userEvent.click(row)
  await expect.poll(() => m.q('session-drawer').getBoundingClientRect().width).toBe(before)
  const card = m.q('transcript').querySelector<HTMLElement>(`[data-item="${row.dataset.item!}"]`)!
  await expect
    .poll(() => {
      const box = card.getBoundingClientRect()
      return card.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 5))
    })
    .toBe(true)
})

describe('Escape with an agent at work', () => {
  it('closes the floating panel first, and stops the agent on the next press', async () => {
    const { m, stop } = await paneAt(800, 'working')
    m.q('drawer-tab-info').focus()
    await userEvent.keyboard('{Escape>4/}')
    await expect.poll(() => panels(m)).toBe(0)
    expect(stop).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(m.q('toggle-session-panel'))
    await userEvent.keyboard('{Escape}')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('closes a file open in the panel, then the panel, then stops the agent', async () => {
    const { m, stop, openAFile } = await paneAt(800, 'working')
    await openAFile()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => m.all('panel-preview').length).toBe(0)
    expect(panels(m)).toBe(1)
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => panels(m)).toBe(0)
    expect(stop).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('stops the agent at once where the panel stands beside the conversation', async () => {
    const { m, stop } = await paneAt(1200, 'working')
    expect(m.q('session-drawer').dataset.fit).toBe('docked')
    await userEvent.keyboard('{Escape}')
    expect(stop).toHaveBeenCalledTimes(1)
    expect(panels(m)).toBe(1)
  })
})
