import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import TaskList from '../../src/renderer/src/components/TaskList.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { TaskPageSource } from '../../src/renderer/src/composables/useConversationTaskPage'
import { DRAWER_W_MIN } from '../../src/renderer/src/lib/drawer'
import { DRAWER_W_MAX } from '../lib/drawer-widths'
import { workReading } from '../../src/renderer/src/lib/work-report'
import type { CastTask } from '../../src/renderer/src/lib/working-together'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'

import type { WhoCalledWhom } from '../../src/shared/who-called-whom'
import { assertDrawn, cutsOf, drawnReady } from './drawn'
import { conv, forestDrawn, task, viewOf } from './forest-fixture'
import { NOW, answer, incoming, walk } from './who-called-whom-picture.fixture'
import { META, drawerProps, mount, unmountAll, visible } from './harness'

/**
 * # ⚑ The agent card draws its current task
 *
 * The Current task `CardSection` draws the active piece’s label, state word, title, and
 * brief. Clamp the brief to three lines with “Show more” below; show a quiet box when no
 * piece is current.
 *
 * ⚑ Measured in a real engine at every width the drawer takes. ⛔ The controls: a short brief offers
 * no *Show more*, and the card of an agent under the strip — whose transcript this window does not
 * hold — draws its piece without a brief rather than with a guessed one.
 */

afterEach(() => {
  unmountAll()
  screenFacts().update({ reading: null })
  screenFacts().update({ goTo: null })
})

const LONG_BRIEF = [
  'Go through a few states, so the person can watch how the window shows each.',
  'Take screenshots, compare the differences between states, and report anything unusual.',
  'Then write it all up in a note for the team so they can read it tomorrow morning,',
  'with every screenshot named after the state it shows and the one that looked wrong first.',
].join(' ')

/** ⚑ The piece's brief, arrived in this conversation as the turn that opened it. */
const briefed = (brief: string) => {
  const state = createTranscript()
  const events = [
    {
      type: 'work_given',
      piece: 'work_63',
      label: 'W63',
      parent: 'work_1',
      givenBy: 'sess_parent',
      title: 'Inspect the window states',
      brief,
    },
    {
      type: 'user_turn',
      text: brief,
      relayedFrom: 'sess_parent',
      relayedFromProfile: 'brobot',
      piece: 'work_63',
      label: 'W63',
    },
  ] as unknown as TranscriptEvent[]
  for (const event of events) applyEvent(state, event, NOW)
  return state
}

function show(read: WhoCalledWhom, state = createTranscript(), width = DRAWER_W_MIN) {
  screenFacts().update({
    reading: { conversation: META.sessionId, read, answered: true, atWork: null },
  })
  return mount(SessionDrawer as never, drawerProps({ state, fromPane: { shown: state } }), {
    width,
    height: 900,
  })
}

const said = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

describe('the agent card draws its current task', () => {
  for (const width of [DRAWER_W_MIN, 460, DRAWER_W_MAX]) {
    it(`🔴 at ${String(width)}px — under the agent, the piece it is on: label, state, title and brief`, async () => {
      const m = show(
        answer({ workTakenIn: walk([incoming()], 'every-piece-of-work-this-one-was-given') }),
        briefed(LONG_BRIEF),
        width,
      )
      await drawnReady()
      const box = m.q('card-task')
      // ⚑ Under the agent, never above it.
      expect(m.q('session-bot').getBoundingClientRect().bottom).toBeLessThanOrEqual(
        box.getBoundingClientRect().top,
      )
      assertDrawn(m.q('cast-taken-heading'), 'the Current task heading')
      expect(said(m.q('cast-taken-heading'))).toBe('Current task')
      const line = m.q('cast-taken-work')
      expect(said(line)).toContain('W63')
      expect(said(line)).toContain('being worked on')
      expect(said(line)).toContain('Inspect the window states')
      assertDrawn(line.querySelector<HTMLElement>('.tword')!, 'the current piece’s state in words')
      // ⚑ The brief, cut at three lines, and the rest one press away.
      const brief = m.q('cast-work-brief')
      expect(visible(brief)).toBe(true)
      expect(brief.textContent).toBe(LONG_BRIEF)
      expect(cutsOf(brief), 'the long brief was not cut').not.toEqual([])
      expect(m.all('card-task-empty')).toHaveLength(0)
    })
  }

  it('🔴 Show more draws the whole brief, and Show less cuts it again', async () => {
    const m = show(
      answer({ workTakenIn: walk([incoming()], 'every-piece-of-work-this-one-was-given') }),
      briefed(LONG_BRIEF),
      DRAWER_W_MIN,
    )
    await drawnReady()
    const more = m.q('cast-work-brief-more')
    expect(said(more)).toBe('Show more')
    more.click()
    await nextTick()
    assertDrawn(m.q('cast-work-brief'), 'the whole brief, after Show more')
    expect(said(m.q('cast-work-brief-more'))).toBe('Show less')
    m.q('cast-work-brief-more').click()
    await nextTick()
    const brief = m.q('cast-work-brief')
    expect(cutsOf(brief), 'Show less did not cut the brief again').not.toEqual([])
  })

  it('measuring the brief is over in one frame, however wide the panel is', async () => {
    const late: string[] = []
    const hear = (event: ErrorEvent): void => {
      if (event.message.includes('ResizeObserver loop')) late.push(where)
    }
    window.addEventListener('error', hear)
    let where = 'opened'
    try {
      const m = show(
        answer({ workTakenIn: walk([incoming()], 'every-piece-of-work-this-one-was-given') }),
        briefed(LONG_BRIEF.slice(0, 170)),
        DRAWER_W_MIN,
      )
      await drawnReady()
      expect(m.all('cast-work-brief-more')).toHaveLength(1)
      for (const width of [DRAWER_W_MAX, DRAWER_W_MIN, DRAWER_W_MAX]) {
        where = `${String(width)} wide`
        m.host.style.width = `${String(width)}px`
        await drawnReady()
        expect(m.all('cast-work-brief-more')).toHaveLength(width === DRAWER_W_MIN ? 1 : 0)
      }
    } finally {
      window.removeEventListener('error', hear)
    }
    expect(late).toEqual([])
  })

  it('a brief given new words while it is shown offers Show more as they need it', async () => {
    const reading = workReading({ label: 'W63', state: 'working' } as never)
    const piece = {
      piece: 'work_63',
      reading,
      open: true,
      state: 'working',
      said: 'Bake',
      given: 0,
    }
    const task = { piece, facets: null, toName: 'you' } as unknown as CastTask
    const words = ref('')
    const Host = defineComponent(
      () => () =>
        h(TaskList, {
          tasks: [task],
          canOpen: false,
          mode: 'current',
          briefs: new Map([[reading.heading, words.value]]),
        }),
    )
    const m = mount(Host, {}, { width: DRAWER_W_MIN, height: 400 })
    const says = async (count: number) => {
      words.value = Array.from({ length: count }, () => 'bread').join(' ')
      await drawnReady()
      const brief = m.q('cast-work-brief')
      const cut = brief.scrollHeight > brief.clientHeight + 1
      expect(m.all('cast-work-brief-more').length > 0, `${String(count)} words`).toBe(cut)
      return { cut, height: brief.clientHeight }
    }
    // As many words as three lines hold.
    let full = 1
    while (!(await says(full + 1)).cut) full += 1
    const fits = await says(full)
    const longer = await says(full * 3)
    expect([fits.cut, longer.cut]).toEqual([false, true])
    expect(longer.height).toBe(fits.height)
    expect((await says(full)).cut).toBe(false)
  })

  it('⛔ THE CONTROL — a brief that fits offers no Show more', async () => {
    const m = show(
      answer({ workTakenIn: walk([incoming()], 'every-piece-of-work-this-one-was-given') }),
      briefed('Check the header.'),
    )
    await drawnReady()
    expect(said(m.q('cast-work-brief'))).toBe('Check the header.')
    expect(m.all('cast-work-brief-more')).toHaveLength(0)
  })

  it('⛔ THE CONTROL — no work given draws the quiet box, and no list', async () => {
    const m = show(answer())
    await drawnReady()
    const empty = m.q('card-task-empty')
    expect(visible(empty)).toBe(true)
    expect(said(empty.querySelector('.says')!)).toBe('No current task')
    expect(said(empty.querySelector('.hint')!)).toBe('Work given to this agent appears here.')
    expect(m.all('cast-taken-work')).toHaveLength(0)
  })

  it('draws the task before it knows who gave it, and then the name', async () => {
    const given = incoming({ fromIdentity: 'worker' })
    const m = mount(
      SessionDrawer as never,
      drawerProps({
        taskPageSource: {
          read: async () => ({
            ok: true,
            conversation: META.sessionId,
            current: {
              kind: 'held',
              piece: given.piece,
              label: given.label,
              title: given.title,
              brief: null,
              giver: given.from,
              state: given.state,
              givenAt: given.givenAt,
              statusLine: null,
            },
            other: [],
            counts: { active: 1, open: 0, closed: 0 },
            next: null,
            rowsUnread: 0,
            ledgersSkipped: 0,
          }),
          revision: 0,
        } satisfies TaskPageSource,
      }),
      { width: DRAWER_W_MIN, height: 900 },
    )
    await expect.poll(() => m.all('cast-taken-work').length).toBe(1)
    expect(said(m.q('cast-taken-work'))).toContain('Inspect the window states')
    expect(said(m.q('cast-work-to'))).toBe('An agent')

    screenFacts().update({
      reading: {
        conversation: META.sessionId,
        read: answer({ workTakenIn: walk([given], 'every-piece-of-work-this-one-was-given') }),
        answered: true,
        atWork: null,
      },
    })
    await expect.poll(() => said(m.q('cast-work-to'))).toBe('worker')
  })

  it('says that the tasks could not be read, and claims no empty list', async () => {
    const m = mount(
      SessionDrawer as never,
      drawerProps({
        taskPageSource: {
          read: async () => ({ ok: false, reason: 'unknown-conversation' }),
          revision: 0,
        } satisfies TaskPageSource,
      }),
      { width: DRAWER_W_MIN, height: 900 },
    )
    const alert = () => m.q('card-task').querySelector('[role="alert"]')
    await expect.poll(alert).not.toBeNull()
    expect(said(alert()!)).toBe('Could not read this conversation’s tasks.')
    expect(m.all('card-task-empty')).toHaveLength(0)
    expect(m.all('loading-cards')).toHaveLength(0)
  })

  it('⛔ THE CONTROL — a kid in the graph draws its piece, and no brief it cannot read', async () => {
    // ⚑ **The graph is the Team page's forest since 2026-09-30** — a kid's card carries the piece it
    // holds, and this window holds no transcript of the kid, so no brief is drawn rather than a
    // guessed one.
    const m = mount(
      TeamForest,
      {
        view: viewOf([
          conv(META.sessionId, null),
          conv('sess_child', META.sessionId),
          task('sess_child', 'work_out', 'W1.1', 'Inspect the window states', META.sessionId),
        ]),
      },
      { width: 1000, height: 700 },
    )
    await forestDrawn()
    const kid = m.q('forest-row-sess_child')
    expect(said(kid.querySelector('[data-cy="forest-row-work_out"]')!)).toContain('W1.1')
    expect(said(kid)).toContain('Inspect the window states')
    expect(m.all('cast-work-brief')).toHaveLength(0)
  })
})
