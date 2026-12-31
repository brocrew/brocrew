import { listingOf } from '../lib/listing-of'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { launchFacts, resolveProviderLaunch } from '../lib/provider-launch-fixture'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import RecentActivity from '../../src/renderer/src/components/RecentActivity.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { theList } from '../../src/shared/model-choice'
import { settle } from '../../look/fixtures/window'
import {
  DARK_PAPER,
  STRESS_THEMES,
  wearReadabilityTheme,
} from '../../look/fixtures/readability-themes'
import { ACTIVITY_NOW, ACTIVITY_WINDOW, EVERY_CARD } from '../../look/fixtures/recent-activity'
import {
  openAChildsWork,
  pointAtTheWorkflow,
  press,
  stackingWindow,
} from './a-window-with-a-workflow-and-nested-agents'
import { aWaitingPageWithEveryCard } from './a-waiting-page-with-every-card'
import { aWaitingPageWithMarkdown } from './a-waiting-page-with-markdown'
import { META, mount, paneProps, record, unmountAll } from './harness'
import { paintedReadings, pictures, unreadDetails } from './what-is-painted-under'

/**
 * Every piece of text the window draws, in the states that stack its surfaces, reads at 4.5:1 on
 * what is painted under it — under every theme the readability check accepts. The check's model
 * decides what a theme may be; this reads the window itself, so a surface the model doesn't know
 * fails here rather than in a person's window.
 *
 * Each text node is read from the window's own pixels (`what-is-painted-under.ts`): what is painted
 * under it with the glyphs hidden, against its ink painted in the glyphs' own layer, over its whole
 * line boxes where it shows. Scrims, floating panels, popovers, pseudo-elements, layers no pointer
 * reaches, pictures, gradients and every group's opacity count as drawn. A line one of the
 * window's named backdrops dims (an overlay's, a dialog's, the palette's, the floating panel's
 * scrim) is not what a person reads there, and disabled controls are exempt, as they are from
 * WCAG's minimum.
 *
 * Turns before the last compaction are faded on purpose (`--summarised-fade`), and are read as if
 * they weren't: their colours at full strength on their real stack, so a theme that makes them
 * unreadable still fails here. Classic keeps its hand-picked colours, which the check doesn't
 * measure; it is held to the same floor with the exceptions named in KNOWN_IN_CLASSIC and the one
 * drawing named in CLASSIC_LIFTED. Every other theme is read with all it draws.
 */

const SHIPPED = ['classic', 'defined', 'brocrew', 'synthwave', 'crew-night'] as const
const pause = (ms = 120): Promise<void> => new Promise((done) => setTimeout(done, ms))

const MODELS: RuntimeBridge['modelList'] = async ({ provider }) => ({
  provider,
  notAsked: null,
  standIn: null,
  models: theList(
    [
      {
        id: 'opus',
        label: 'Opus',
        efforts: [{ id: 'high', label: 'high' }],
        defaultEffort: 'high',
        isDefault: true,
      },
    ],
    [],
  ),
  lastPicked: null,
  startsOn: null,
})

/** Press `selector`, which must be there: a state whose control is missing is not brought about. */
async function mustPress(root: ParentNode, selector: string): Promise<void> {
  if (!(await press(root, selector))) throw new Error(`there is no ${selector} to press`)
}

/** A conversation's Changes tab, its one changed file open. */
async function aChangedFileOpen(): Promise<HTMLElement> {
  await page.viewport(1200, 820)
  const change = {
    type: 'file_change',
    source: 'provider',
    changes: [
      {
        path: 'pages/hours.md',
        status: 'modified',
        added: 1,
        removed: 1,
        diff: '@@ -8,3 +8,3 @@\n Open at eight\n-Closed on Monday\n+Closed on Sunday\n Bread first',
      },
    ],
  }
  const m = mount(
    ConversationPane,
    paneProps({ record: record([change as never]), drawerOpen: true, drawerTab: 'changes' }),
    { width: 1200, height: 820 },
  )
  await settle()
  await mustPress(m.host, '[data-cy="files-changes"] .fold')
  await settle()
  await mustPress(m.host, '[data-cy="changes-row-pages/hours.md"]')
  await pause(300)
  return m.host
}

/** Each state of the window that stacks its surfaces, brought about as a person would. */
const STATES: readonly [string, () => Promise<Element>][] = [
  [
    'Waiting on you, markdown question words and added notes',
    async () => {
      await page.viewport(1180, 1400)
      const m = await aWaitingPageWithMarkdown(1180, 1400)
      m.q('question-more').click()
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you, a markdown command to approve, its details open',
    async () => {
      await page.viewport(1180, 1400)
      const m = await aWaitingPageWithMarkdown(1180, 1400)
      m.q('waiting-pill-approvals').click()
      await pause()
      for (const more of m.host.querySelectorAll<HTMLDetailsElement>('details.pq-more'))
        more.open = true
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you, markdown to-dos',
    async () => {
      await page.viewport(1180, 1400)
      const m = await aWaitingPageWithMarkdown(1180, 1400)
      m.q('waiting-pill-todo').click()
      await pause()
      m.q('waiting-todo-more-req_todo').click()
      await pause()
      return m.host
    },
  ],
  [
    'docked, a workflow under the pointer',
    async () => {
      const m = await stackingWindow()
      // The conversation list scrolls below the menu. Bring the active row into the picture too.
      m.host.querySelector('.rail-item.active [data-place]')?.scrollIntoView({ block: 'center' })
      await pointAtTheWorkflow(m)
      return m.host
    },
  ],
  [
    'a compact sub-agent card',
    async () => {
      const m = await stackingWindow()
      const cards = m.host.querySelectorAll<HTMLElement>('.subagent')
      cards[cards.length - 1]?.scrollIntoView({ block: 'center' })
      await pause()
      return m.host
    },
  ],
  ['the right-hand panel floating', async () => (await stackingWindow(760)).host],
  [
    'turns before the last compaction, scrolled into view',
    async () => {
      const m = await stackingWindow()
      m.host.querySelector('.summarised-out')?.scrollIntoView({ block: 'center' })
      await pause()
      return m.host
    },
  ],
  ['a changed file open', aChangedFileOpen],
  [
    'a changed file open, old and new side by side',
    async () => {
      const host = await aChangedFileOpen()
      await mustPress(host, '[data-cy="diff-view-split"]')
      await pause()
      return host
    },
  ],
  [
    'a dialog open',
    async () => {
      const m = await stackingWindow()
      await mustPress(m.host, '.card-section .text-action')
      await pause()
      // The dialog is drawn in the overlay, outside the window's own element.
      return document.body
    },
  ],
  [
    'a child’s work open',
    async () => {
      const m = await stackingWindow()
      await openAChildsWork(m)
      return document.body
    },
  ],
  [
    'an answer card waiting, its answer chosen and under the pointer',
    async () => {
      const m = await stackingWindow(1180, [
        [
          {
            type: 'user_input_request',
            id: 'toolu_question',
            prompt: 'AskUserQuestion',
            questions: [
              {
                id: 'q0',
                prompt: 'Which header should ship?',
                options: [{ label: 'The bold one' }, { label: 'The quiet one' }],
                multiSelect: false,
              },
            ],
          },
          Date.now() - 1_000,
        ],
      ])
      const answer = m.host.querySelector<HTMLElement>('[data-cy="user-input-answer"]')
      answer?.scrollIntoView({ block: 'center' })
      await mustPress(m.host, '[data-cy="user-input-choice-q0"][data-option="The bold one"]')
      await pause(200)
      // The answer button, ready now, under the pointer.
      if (answer) await userEvent.hover(answer)
      await pause(200)
      return m.host
    },
  ],
  [
    'an agent at work, a message typed for it',
    async () => {
      const m = await stackingWindow(
        1180,
        [[{ type: 'status', state: 'working' }, Date.now() - 1_000]],
        { draft: 'And then check the menu on a phone.' },
      )
      await pause()
      return m.host
    },
  ],
  [
    'the model picker open',
    async () => {
      await page.viewport(1200, 900)
      ;(window as { api?: unknown }).api = {
        runtime: {
          providerCatalogue: async () => PROVIDER_DESCRIPTORS,
          modelList: MODELS,
          providerLaunchChoices: async (
            input: Parameters<RuntimeBridge['providerLaunchChoices']>[0],
          ) => launchFacts(await MODELS(input)),
          resolveProviderLaunch: async (
            input: Parameters<RuntimeBridge['resolveProviderLaunch']>[0],
          ) => resolveProviderLaunch(input, null),
          listResumable: async () => [],
          listUnresumable: async () => [],
          listConversations: listingOf(async () => []),
        },
      }
      const r = record([{ type: 'assistant_message', text: 'hello' } as never])
      r.meta = { ...META, settings: { ...META.settings, model: 'opus', reasoningEffort: 'high' } }
      const m = mount(
        ConversationPane as Component,
        {
          ...paneProps({ record: r, drawerOpen: true, drawerTab: 'open' }),
          pickModel: async () => ({ theLastPick: true }),
        },
        { width: 1200, height: 900 },
      )
      await settle()
      await mustPress(m.host, '[data-cy="card-run-model"]')
      await pause()
      return document.body
    },
  ],
  [
    'the sign-in bar, its button under the pointer',
    async () => {
      await page.viewport(1200, 900)
      const r = record([{ type: 'assistant_message', text: 'hello' } as never])
      r.meta = { ...META, liveness: { ...META.liveness, signInSuperseded: true } } as never
      const m = mount(ConversationPane as Component, paneProps({ record: r }), {
        width: 1200,
        height: 900,
      })
      await settle()
      const button = m.host.querySelector<HTMLElement>('.sign-in-bar-button')
      if (button) await userEvent.hover(button)
      await pause(300)
      return m.host
    },
  ],
  [
    'the Recent activity page, every kind of card, a line under the pointer',
    async () => {
      await page.viewport(1200, 900)
      const m = mount(
        RecentActivity as Component,
        { reading: EVERY_CARD, windowMs: ACTIVITY_WINDOW, clock: ACTIVITY_NOW },
        { width: 1200, height: 900 },
      )
      await settle()
      const line = m.host.querySelector<HTMLElement>('[data-cy="activity-line"]')
      if (line) await userEvent.hover(line)
      await pause(300)
      return m.host
    },
  ],
  [
    'Waiting on you, with usage and requests, each request’s details open',
    async () => {
      await page.viewport(1200, 900)
      const m = await aWaitingPageWithEveryCard(1180, 900)
      // A closed disclosure draws nothing to read, so each request's details are open.
      for (const more of m.host.querySelectorAll<HTMLDetailsElement>('details.pq-more'))
        more.open = true
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you, with stopped work',
    async () => {
      await page.viewport(1200, 900)
      const m = await aWaitingPageWithEveryCard(1180, 900)
      m.q('waiting-pill-work').click()
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you with every kind of card, its to-dos',
    async () => {
      await page.viewport(1200, 900)
      const m = await aWaitingPageWithEveryCard(1180, 900, true)
      m.q('waiting-pill-todo').click()
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you with every kind of card, the work that needs you',
    async () => {
      await page.viewport(1200, 900)
      const m = await aWaitingPageWithEveryCard(1180, 900, true)
      m.q('waiting-pill-work').click()
      await pause()
      return m.host
    },
  ],
  [
    'Waiting on you with every kind of card, its approvals',
    async () => {
      await page.viewport(1200, 900)
      const m = await aWaitingPageWithEveryCard(1180, 900, true)
      m.q('waiting-pill-approvals').click()
      await pause()
      // The list stands oldest first, so the rule ask and the server request lead it.
      for (const more of m.host.querySelectorAll<HTMLDetailsElement>(
        'details.pq-more, details.request-means',
      ))
        more.open = true
      await pause()
      return m.host
    },
  ],
]

/**
 * What proves each state is brought about: the elements whose words must be read in it (drawn,
 * on screen and read, not merely present), and what else must hold of it.
 */
interface Proof {
  readonly read: readonly string[]
  readonly holds?: () => string | null
}

const PROOF: Record<string, Proof> = {
  'docked, a workflow under the pointer': {
    read: ['[data-cy="workflow-head"]:hover', '.rail-item.active [data-place]'],
  },
  'a compact sub-agent card': { read: ['.subagent [data-cy="subagent-head"]'] },
  'the right-hand panel floating': { read: ['.session-drawer.fit-overlay'] },
  'turns before the last compaction, scrolled into view': { read: ['.summarised-out'] },
  'a changed file open': {
    read: ['.dl.add .lc', '.dl.add .gut', '.dl.del .lc', '.dl.del .gut', '.dl.ctx .ln'],
  },
  'a changed file open, old and new side by side': {
    read: ['.ds .lc.add', '.ds .lc.del', '.ds .ln'],
  },
  'a dialog open': { read: ['.overlay-host .list-dialog'] },
  'a child’s work open': { read: ['[data-cy="child-work-part"]'] },
  'an answer card waiting, its answer chosen and under the pointer': {
    read: ['[data-cy="user-input-answer"]:not(:disabled):hover'],
  },
  'an agent at work, a message typed for it': {
    read: [
      'form.composer.busy [data-cy="queue-prompt"]',
      'form.composer.busy [data-cy="interrupt-send-prompt"]',
    ],
    holds: () =>
      (
        document.querySelector<HTMLTextAreaElement>('form.composer.busy textarea')?.value ?? ''
      ).trim()
        ? null
        : 'the busy composer holds no message',
  },
  'the model picker open': { read: ['[data-cy="model-picker-panel"]:popover-open'] },
  'the sign-in bar, its button under the pointer': { read: ['.sign-in-bar-button:hover'] },
  'the Recent activity page, every kind of card, a line under the pointer': {
    read: [
      '[data-cy="activity-skill-import"]',
      '[data-cy="activity-line"]:hover',
      '[data-cy="activity-claimed-note"]',
    ],
  },
  'Waiting on you, markdown question words and added notes': {
    read: [
      '[data-cy="question-words"] strong',
      '[data-cy="question-context"] code',
      '[data-cy="persons-queue-asked-part"] .md-chat strong',
    ],
  },
  'Waiting on you, a markdown command to approve, its details open': {
    read: ['[data-cy="permission-detail"]'],
  },
  'Waiting on you, markdown to-dos': {
    read: ['.todo-lead strong', '.todo-text [data-cy="message-link-text"]', '.todo-text code'],
  },
  'Waiting on you, with usage and requests, each request’s details open': {
    read: [
      'details.pq-more[open] .pq-more-body',
      '[data-cy="persons-queue-wall-says-claude"]',
      '.pq-row .pq-hop',
    ],
  },
  'Waiting on you, with stopped work': {
    read: [
      '[data-cy="persons-queue-stall"] .pq-stall-says',
      '[data-cy="waiting-stopped-says-work_41"]',
    ],
  },
  'Waiting on you with every kind of card, its to-dos': {
    read: ['[data-cy="waiting-todo-head-req_todo"]'],
  },
  'Waiting on you with every kind of card, the work that needs you': {
    read: ['.wait-says'],
  },
  'Waiting on you with every kind of card, its approvals': {
    read: ['.asks > .ask .ask-text', '.request-who'],
  },
}

type Readings = Awaited<ReturnType<typeof paintedReadings>>

/**
 * Brings a state about and reads it, failing unless the state is proved: its control was there,
 * what it is about is drawn and holds what it should, and its words were read where they show.
 */
async function brought(
  state: string,
  bring: () => Promise<Element>,
  proof = PROOF[state],
): Promise<Readings> {
  if (!proof) throw new Error(`${state} says nothing that proves it is brought about`)
  await bring()
  for (const selector of proof.read)
    if (!document.querySelector(selector))
      throw new Error(`${state} is not brought about: no ${selector}`)
  const wrong = proof.holds?.()
  if (wrong) throw new Error(`${state} is not brought about: ${wrong}`)
  const readings = await paintedReadings(document.body, '.summarised-out')
  for (const selector of proof.read) {
    const shown = [...document.querySelectorAll(selector)]
    if (
      !readings.some(
        ({ node, reading }) => reading.is === 'read' && shown.some((e) => e.contains(node)),
      )
    )
      throw new Error(`${state} is not brought about: nothing in ${selector} was read on screen`)
  }
  return readings
}

/** Where a piece of text sits, in a few class names. */
function placeOf(el: Element): string {
  const parts: string[] = []
  for (let e: Element | null = el; e && parts.length < 3; e = e.parentElement) {
    const cls = [...e.classList].slice(0, 2).join('.')
    parts.unshift(`${e.tagName.toLowerCase()}${cls ? '.' + cls : ''}`)
  }
  return parts.join(' > ')
}

/**
 * Every visible piece of text under `root` that reads under 4.5:1 or that could not be read, how
 * many were read, and how many faded turns were on screen.
 */
function faintText(
  root: Element,
  readings: Readings,
): { faint: string[]; read: number; faded: number } {
  const faint: string[] = []
  let read = 0
  let faded = 0
  for (const { node, reading } of readings) {
    // Redrawn while pictured, so it has no place now: it passes only if the pictures read it
    // well, or a named cover or nothing drawn passed it over.
    if (!node.isConnected) {
      const low = reading.is === 'read' && reading.ratio < 4.5
      if (reading.is === 'unread' || low)
        faint.push(
          `${low ? reading.ratio.toFixed(2) : 'unread'} redrawn while pictured "${node.textContent!.trim().slice(0, 30)}" [${unreadDetails.get(node) ?? 'read'}]`,
        )
      continue
    }
    if (!root.contains(node)) continue
    const el = node.parentElement
    if (!el || el.closest('svg, option, script, style, [hidden]')) continue
    if (el.closest(':disabled, [aria-disabled="true"]')) continue
    // Faded turns on screen.
    if (el.closest('.summarised-out') && reading.is === 'read') faded++
    // A text the sampler saw drawn and could read no pixel of, with no named cover over it.
    if (reading.is === 'unread') {
      faint.push(
        `unread ${placeOf(el)} "${node.textContent!.trim().slice(0, 30)}" [${unreadDetails.get(node)}]`,
      )
      continue
    }
    if (reading.is !== 'read') continue
    read++
    if (reading.ratio < 4.5)
      faint.push(
        `${reading.ratio.toFixed(2)} ${placeOf(el)} "${node.textContent!.trim().slice(0, 30)}"`,
      )
  }
  return { faint, read, faded }
}

/**
 * Classic's own colours that read under the floor, each measured and kept for a later decision:
 * classic's --muted on the model picker's panel-3. Any other miss under classic fails.
 */
const KNOWN_IN_CLASSIC = [
  // The picker's model heading and its effort legend: --muted #5e6b82 on panel-3, 4.47:1.
  'the model picker open: 4.47 div.inside > section.provider > h4 "Model"',
  'the model picker open: 4.47 div.inside > fieldset.efforts > legend "Effort"',
]

/**
 * Classic's decorative paper network drawing (`--paper-wash`), a 6% line and 10% dots over the
 * page, is lifted while classic is read, and only for classic: no other theme draws it, and every
 * other theme is read with all it draws. Where a line or a dot crosses faint text it drops that
 * text to about 3.81:1 on the second wash, 4.09:1 on the page, and where they fall depends on the
 * width of the clock times beside the words, so the reading would change with when and where the
 * test runs. This is a known open decision about classic's own colours, not a pass.
 */
const CLASSIC_LIFTED = { token: '--paper-wash', worst: 3.81 } as const

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
let previousApi: PropertyDescriptor | undefined
beforeEach(() => {
  // The clock stands still, timers run: the window's times ("56s ago") follow the clock, and a
  // text redrawn between the pictures of it is not the text they were taken of.
  vi.useFakeTimers({ toFake: ['Date'] })
  previousApi = Object.getOwnPropertyDescriptor(window, 'api')
  Reflect.deleteProperty(window, 'api')
})
afterEach(() => {
  vi.useRealTimers()
  applyTheme(null)
  unmountAll()
  usePersonsQueue().forget()
  Reflect.deleteProperty(window, 'api')
  if (previousApi) Object.defineProperty(window, 'api', previousApi)
})
afterAll(async () => {
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

describe('a state the sweep cannot bring about fails, rather than reading the window without it', () => {
  it('⛔ its control is missing', async () => {
    await expect(
      brought('a dialog open', async () => {
        const m = await stackingWindow()
        await mustPress(m.host, '.no-such-control')
        return document.body
      }),
    ).rejects.toThrow('there is no .no-such-control to press')
  })

  it('⛔ what it opens is not drawn', async () => {
    await expect(
      brought('a dialog open', async () => (await stackingWindow()).host),
    ).rejects.toThrow('a dialog open is not brought about: no .overlay-host .list-dialog')
  })

  it('⛔ a faded turn that is there but out of view', async () => {
    await expect(
      brought('turns before the last compaction, scrolled into view', async () => {
        const long = { type: 'assistant_message', text: 'One more line.\n\n'.repeat(30) }
        const m = await stackingWindow(1180, [[long, Date.now()]])
        expect(
          m.host.querySelector('.summarised-out'),
          'the window holds a faded turn',
        ).not.toBeNull()
        return m.host
      }),
    ).rejects.toThrow('nothing in .summarised-out was read on screen')
  })

  it('⛔ an agent at work with nothing typed', async () => {
    await expect(
      brought('an agent at work, a message typed for it', async () => {
        const m = await stackingWindow(1180, [
          [{ type: 'status', state: 'working' }, Date.now() - 1_000],
        ])
        expect(m.host.querySelector('form.composer.busy'), 'the composer is busy').not.toBeNull()
        return m.host
      }),
    ).rejects.toThrow('an agent at work, a message typed for it is not brought about')
  })

  it('⛔ another popover open, with the model picker closed', async () => {
    await expect(
      brought('the model picker open', async () => {
        const m = await stackingWindow()
        const other = document.createElement('div')
        other.setAttribute('popover', 'auto')
        other.textContent = 'Some other popover'
        document.body.append(other)
        onTestFinished(() => other.remove())
        other.showPopover()
        return m.host
      }),
    ).rejects.toThrow(
      'the model picker open is not brought about: no [data-cy="model-picker-panel"]:popover-open',
    )
  })

  it('⛔ a text redrawn while it is pictured, which the pictures could not read', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<p style="color: #111; background: #fff">56s ago</p>'
    document.body.append(host)
    onTestFinished(() => host.remove())
    // As a clock's tick does: the paragraph gets a new text node once the glyphs are hidden.
    const redraw = new MutationObserver((changes) => {
      const hidden = changes.some((change) =>
        [...change.addedNodes].some((node) => node.textContent?.includes('text-fill-color')),
      )
      if (!hidden) return
      redraw.disconnect()
      host.querySelector('p')!.textContent = '57s ago'
    })
    redraw.observe(document.head, { childList: true })
    onTestFinished(() => redraw.disconnect())
    const { faint } = faintText(host, await paintedReadings(host))
    expect(faint).toEqual([
      expect.stringMatching(/^unread redrawn while pictured "56s ago" \[box /),
    ])
  })

  it('⚑ a text that moves while it is pictured is read again where it settles', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<p style="color: #111; background: #fff">Jobs</p>'
    document.body.append(host)
    onTestFinished(() => host.remove())
    // As a panel grows over a late answer: a line appears above the text once the glyphs are hidden.
    const grow = new MutationObserver((changes) => {
      const hidden = changes.some((change) =>
        [...change.addedNodes].some((node) => node.textContent?.includes('text-fill-color')),
      )
      if (!hidden) return
      grow.disconnect()
      const line = document.createElement('div')
      line.style.height = '29px'
      host.prepend(line)
    })
    grow.observe(document.head, { childList: true })
    onTestFinished(() => grow.disconnect())
    const readings = await paintedReadings(host)
    expect(faintText(host, readings).faint).toEqual([])
    expect(readings.map(({ reading }) => reading.is)).toEqual(['read'])
  })

  it('⚑ every state says what proves it is brought about', () => {
    expect(STATES.map(([state]) => state).filter((state) => !PROOF[state])).toEqual([])
  })
})

describe('every text the window draws reads on what is under it', () => {
  it.each(
    STATES.filter(([state]) => state.startsWith('a changed file open')).map(([state, bring]) => ({
      state,
      bring,
    })),
  )('on dark paper whose theme names no scheme, $state', async ({ state, bring }) => {
    wearReadabilityTheme(DARK_PAPER)
    const readings = await brought(state, bring)
    const diff = document.querySelector('[data-cy="diff-body"]')!
    expect(faintText(diff, readings).faint).toEqual([])
  })

  // Each theme in each state is its own case, with its own time, and says what it cost, so a
  // slower machine shows its headroom. The theme's last case adds up what its states read.
  describe.each([...SHIPPED, ...STRESS_THEMES])('under %s', (theme) => {
    const tally = { read: 0, faded: 0, found: [] as string[] }

    it.each(STATES.map(([state, bring]) => ({ state, bring })))(
      '$state',
      async ({ state, bring }) => {
        const plain = document.createElement('style')
        plain.textContent =
          theme === 'classic' ? `* { ${CLASSIC_LIFTED.token}: none !important; }` : ''
        document.head.append(plain)
        onTestFinished(() => plain.remove())
        const at = { taken: pictures.taken, ms: pictures.ms, clock: performance.now() }
        wearReadabilityTheme(theme)
        let root: Element = document.body
        const readings = await brought(state, async () => (root = await bring()))
        const seen = faintText(root, readings)
        console.warn(
          `${theme} · ${state}: ${pictures.taken - at.taken} pictures, ${Math.round(pictures.ms - at.ms)} ms of ${Math.round(performance.now() - at.clock)} ms`,
        )
        tally.read += seen.read
        tally.faded += seen.faded
        const found = seen.faint.map((one) => `${state}: ${one}`)
        tally.found.push(...found)
        expect(seen.read, 'the window draws text in this state').toBeGreaterThan(0)
        expect(found).toEqual(
          theme === 'classic' ? KNOWN_IN_CLASSIC.filter((one) => one.startsWith(`${state}: `)) : [],
        )
      },
    )

    it('across its states', () => {
      expect(tally.read, 'the window draws text in these states').toBeGreaterThan(200)
      expect(tally.faded, 'turns before the last compaction are read too').toBeGreaterThan(0)
      expect(tally.found).toEqual(theme === 'classic' ? KNOWN_IN_CLASSIC : [])
    })
  })
})
