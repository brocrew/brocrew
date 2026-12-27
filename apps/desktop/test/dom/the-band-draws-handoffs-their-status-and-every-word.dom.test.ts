import type { AgentState } from '../../src/shared/agent-state-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { facetsOfState, type RailSays } from '../../src/renderer/src/lib/agent-state'
import { agentStateWords } from '../../src/shared/agent-state'
import { DRAWER_W_MIN, TRANSCRIPT_MIN } from '../../src/renderer/src/lib/drawer'
import { DRAWER_W_MAX } from '../lib/drawer-widths'
import type { WhoCalledWhom, WorkEdge } from '../../src/shared/who-called-whom'
import type { WhatIsBeingDone } from '../../src/shared/what-is-being-done'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { NOBODY_IN_THIS_APP_SPAWNED_IT } from './retired-relationship-wording.fixture'
import { assertClippedButTold, assertDrawn, describeCarrier, drawnReady, sweep } from './drawn'
import { drawerProps, mount, type Mounted } from './harness'
import {
  cleanUp,
  NOW,
  identity,
  spawn,
  edge,
  agentRows,
  rowOf,
  kidIn,
  piecesOn,
  given,
  walk,
  answer,
  show,
} from './who-called-whom-picture.fixture'

/**
 * The who-called-whom band beyond its first picture: handoffs that are not spawns, the status
 * fold, the ink at the narrowest column, what the band deliberately does not say, and that every
 * word is on screen. The shared fixture is `who-called-whom-picture.fixture.ts`.
 */

afterEach(cleanUp)

/* ------------------------------------------------------------------ §4 */

describe('§4 · a spawn and a handoff are two edges', () => {
  /**
   * ⛔ **A recipient the spawn list does not name is still drawn**, and the band says nothing about
   * why it is there — never *was never spawned*, which this read cannot know.
   *
   * ## 🔴 631 · the GROUP is gone and the separation is not
   *
   * ⛔ **`cast-others` was a group of cards and there are no cards on this band.** ⚑ What keeps the
   * two edges apart now is the STRIP: it holds exactly what the spawn walk named, and a work row
   * may never put a conversation into it. ⚠️ The work itself is not lost — it is a line of its own
   * carrying the recipient's conversation on `data-conversation` and its own label, which is
   * `540` §0's property expressed directly instead of by nesting.
   *
   * ⛑ **What died with the markup is the WORDS, and it is named rather than dropped quietly.**
   * *sent work to · not listed as a child* was drawn by nothing here, and the fold no longer carries
   * it, so the band explains the relation no longer. 🔴 **The forbidden claim is still pinned**,
   * because that is the one sentence this read may never produce.
   */
  it('⛔ work to a conversation this one did not spawn is drawn without joining the children', async () => {
    const m = await show({
      identities: [identity('peer', 'Peer')],
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_child' })],
          'every-conversation-this-one-spawned',
        ),
        workGivenOut: walk(
          [
            edge({ piece: 'work_child', to: 'sess_child' }),
            edge({ piece: 'work_peer', label: 'W1.9', to: 'sess_peer', toIdentity: 'peer' }),
          ],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })

    // An agent outside the spawn walk gets its own strip chip after the children and is never
    // merged with one of them.
    const agents = agentRows(m.q('cast-children-strip'))
    expect(
      agents.map(
        (row) => row.querySelector<HTMLElement>('[data-cy^="cast-tile-name-"]')?.dataset.cy,
      ),
    ).toEqual(['cast-tile-name-sess_child', 'cast-tile-name-sess_peer'])
    expect(m.q('cast-tile-name-sess_peer').textContent?.trim()).toBe('Peer')

    // Both pieces are drawn under their respective recipients in the graph.
    for (const conversation of ['sess_child', 'sess_peer']) {
      const lines = [...piecesOn(kidIn(m, conversation))]
      expect(lines.map((el) => el.dataset.conversation)).toEqual([conversation])
      expect(rowOf(lines[0]!)?.dataset.conversation, `${conversation}’s work left its block`).toBe(
        conversation,
      )
    }
    // ⚑ **Told apart by the LABEL as well as by the attribute** — `540` §0, visible to a reader.
    expect(piecesOn(kidIn(m, 'sess_peer'))[0]?.textContent).toContain('W1.9')

    // ⛔ **The claim this read cannot make, still refused.**
    expect(m.q('working-together').textContent).not.toContain('was never spawned')
  })

  /**
   * ⚑ **A child with no work is still drawn**, because a spawn is an edge of its own.
   *
   * Spawned children are horizontal tiles. The spawn row determines membership, and the
   * conversation’s id names the element, `cast-tile-name-<conversation>`, rather than a
   * profile slug or task id.
   */
  it('⚑ a spawned conversation nothing was given is drawn anyway', async () => {
    const m = await show({
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_idle' })],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(1)
    expect(m.q('cast-tile-name-sess_idle')).toBeTruthy()
    // ⛔ **…and no piece of work at all**, which is what makes this a SPAWN edge rather than a work
    // one: the strip drew it with nothing in `workGivenOut` to draw it from.
    expect(given(m)).toHaveLength(0)
  })

  /**
   * ⚠️ **A recipient built from a work row alone carries NO state**, because no session row was
   * read for it — v2.8's *"missing conversation detail can leave only its supplied reference"*.
   *
   * ## 🔴 631 · the card is gone and the refusal is not
   *
   * ⛔ **The recipient is named on the task LINE now**, and the only thing on that line that could
   * say what a conversation is doing is its plate. ⚑ So the doing read is PLANTED for `sess_peer`
   * and the line still draws `081`'s faceless mark: `recipientCard` holds no session row and
   * refuses to ask {@link WhatIsBeingDone} about one — *"this band answering a question the read
   * did not ask"*.
   *
   * ⚠️ **The control is the SAME conversation in the other role.** One spawn row is the whole
   * difference, and the identical reading then reaches the plate — so `unknown` above is a fact
   * about the card rather than about a fixture that planted nothing
   * ([[a-fixture-must-plant-what-the-subject-eats]]).
   *
   * ⛑ **`unknown` is never `idle`**, which is `632`'s three absences pinned at the row a work edge
   * builds — and the plate is `dot` sized, so the word is on `data-doing` rather than on a face.
   */
  it('⚠️ a non-child recipient is named and says nothing about what it is doing', async () => {
    const doing: WhatIsBeingDone = {
      readAt: NOW,
      conversations: [
        {
          conversation: 'sess_peer',
          identity: 'peer',
          told: { said: 'an-activity', phase: 'thinking', detail: null },
          status: 'working',
          streaming: false,
          since: NOW - 30_000,
          context: null,
        },
      ],
    }

    const only = await show({
      identities: [identity('peer', 'Peer')],
      atWork: doing,
      read: answer({
        workGivenOut: walk(
          [edge({ to: 'sess_peer', toIdentity: 'peer' })],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })
    const row = given(only)[0]!
    // ⚑ **Named, and named by `agentName` from the roster** — the supplied reference, drawn on its
    // chip on the strip, and its piece sits on its own card in the graph.
    expect(row.dataset.conversation).toBe('sess_peer')
    expect(only.q('cast-tile-name-sess_peer').textContent?.trim()).toBe('Peer')
    expect(rowOf(row)?.dataset.conversation).toBe('sess_peer')
    // ⛔ **And saying nothing about what it is doing, with the answer sitting in the reading** — on
    // its chip, the band's own face for it since the card under the strip went (2026-09-30).
    const chip = (m: Mounted, id: string) =>
      m
        .q('cast-children-strip')
        .querySelector<HTMLElement>(`[data-conversation="${id}"] [data-cy="agent-state"]`)
    expect(
      chip(only, 'sess_peer')?.dataset.doing,
      'a conversation no session row was read for wears a face',
    ).toBe('unknown')
    only.unmount()

    // 🔴 **The control** — one spawn row, the same reading, the same conversation.
    const spawned = await show({
      identities: [identity('peer', 'Peer')],
      atWork: doing,
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_peer', identity: 'peer' })],
          'every-conversation-this-one-spawned',
        ),
        workGivenOut: walk(
          [edge({ to: 'sess_peer', toIdentity: 'peer' })],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })
    expect(
      chip(spawned, 'sess_peer')?.dataset.doing,
      'the planted reading reaches no plate at all',
    ).toBe('thinking')
  })
})

/* ------------------------------------------------------------------ §5 */

describe('§5 · the status fold is lossy, and it is not silently so', () => {
  const withState = (state: WorkEdge['state'], over: Partial<WorkEdge> = {}) =>
    show({
      read: answer({
        children: walk([spawn()], 'every-conversation-this-one-spawned'),
        workGivenOut: walk([edge({ state, ...over })], 'every-conversation-this-one-gave-work-to'),
      }),
    })

  /**
   * 🔴 **v2.8 folds work to `open | answered` and this app has FIVE states, two of them closed.**
   * ⛔ Taken back is not answered, and a two-valued fold would print the second over the first.
   */
  it('🔴 work a parent took back never reads as answered', async () => {
    const m = await withState('withdrawn', { endedAt: NOW - 60_000 })
    const row = given(m)[0]!
    // ⚑ **2026-09-30 · the piece is read on its holder's card in the Graph tab's forest** — the
    // band's rows carried the raw `data-state` and went with the card under the strip; the fold's
    // lossy half is read off the mark's word and its glyph, which the forest's line carries.
    // 🔴 **631 · the state WORD moved out of the row's ink and onto the status mark**, which
    // carries it as its `aria-label` and its `title` — the template's own rule: *"a status told by
    // shape alone is a status for people who can separate shapes"*. ⚠️ **The word did not move,
    // the carrier did**, so this reads the mark rather than the row's text.
    const mark = row.querySelector<HTMLElement>('[data-cy="forest-task-mark"]')
    expect(mark, 'the row drew no status mark').not.toBeNull()
    expect(mark!.getAttribute('aria-label')).toBe('taken back')
    expect(mark!.title).toBe('taken back')
    // ⛔ **The CLOSED glyph**, so the half of the fold a person reads without hovering is pinned too.
    expect(mark!.textContent?.trim()).toBe('●')
    // ⛔ **And nothing on the row says *answered*** — neither the visible line nor the mark's word,
    // which are the only two places a two-valued fold could have printed it.
    expect(row.textContent).not.toContain('answered')
    expect(mark!.title).not.toContain('answered')
  })

  /** ⚑ **`stalled` is OPEN** — HO-018 §2.1's ruling, read off the table rather than re-derived. */
  it('⚑ work nothing is driving is still open, and says what it is', async () => {
    const m = await withState('stalled')
    const row = given(m)[0]!
    // 🔴 **631 · the word is on the status mark now** — see the row above's note.
    // ⛔ **`toBe` and not `toContain`**: *not being worked on* CONTAINS *being worked on*, so a
    // containment here would pass on the very state this one exists to tell apart.
    const mark = row.querySelector<HTMLElement>('[data-cy="forest-task-mark"]')
    expect(mark, 'the row drew no status mark').not.toBeNull()
    expect(mark!.getAttribute('aria-label')).toBe('not being worked on')
    // ⛔ **The OPEN glyph** — the only part of this a person reads without hovering.
    expect(mark!.textContent?.trim()).toBe('○')
  })

  /**
   * ⛔ **A reply is the only thing that closes work as answered.**
   *
   * The band’s task row shows id, agent, status icon, and truncated description, so `done`,
   * `blocked`, and `failed` currently look identical there. `work-report-outcome` remains
   * visible in the transcript and Work tab, asserted by `work-report.dom.test.ts`. This
   * records the current band without forbidding a future outcome display.
   *
   * ⛔ **What the band still owes a reader is the LIFECYCLE**: a reply closed it, and the word is
   * `answered` rather than any of the four open ones.
   */
  it('⛔ an answered piece of work reads as closed, and says the word', async () => {
    const m = await withState('answered', { outcome: 'done', endedAt: NOW - 30_000 })
    const row = given(m)[0]!
    const mark = row.querySelector<HTMLElement>('[data-cy="forest-task-mark"]')
    expect(mark, 'the row drew no status mark').not.toBeNull()
    expect(mark!.getAttribute('aria-label')).toBe('answered')
    expect(mark!.textContent?.trim()).toBe('●')
  })

  /**
   * ⛔ **Never inferred from a CONVERSATION's state.** A child this app is no longer running, with
   * work still open, leaves that work open — HO-018 §2's principle, on the surface.
   *
   * 🔴 **631 · the child's navigation WORD went with the cards, and the premise is RE-POINTED
   * rather than dropped.** ⛔ The hazard has to be on the path this code walks: a test that read
   * only the work row would pass over a child that was running perfectly well, which is the one
   * input this test exists for. ⚑ **The strip still says it** — the tile's plate is
   * `sessionFacets` over `running === 'not-running'`, so its BEING is `ended`, and that is the
   * band's whole remaining statement about a conversation this app is not running.
   */
  it('⛔ a child this app is not running leaves its unfinished work open', async () => {
    const m = await show({
      read: answer({
        children: walk([spawn({ running: 'not-running' })], 'every-conversation-this-one-spawned'),
        workGivenOut: walk(
          [edge({ state: 'working' })],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })
    const plate = m
      .q('cast-tile-name-sess_child')
      .closest('li')!
      .querySelector<HTMLElement>('[data-cy="agent-state"]')
    expect(plate, 'the child drew no plate in the strip').not.toBeNull()
    // ⚑ **D-017b · doing nothing here, and no ring that says it stopped** (`05` rule 5): the plate
    // was drawn `ended`; it is `idle` with no being now, and the work is what says it is open.
    expect(plate!.dataset.doing).toBe('idle')
    expect(plate!.dataset.being).toBeUndefined()
    const row = given(m)[0]!
    // ⛔ **`toBe` and not `toContain`** — *not being worked on* contains this string, and those two
    // states are exactly what this test has to tell apart.
    const mark = row.querySelector<HTMLElement>('[data-cy="forest-task-mark"]')
    expect(mark, 'the row drew no status mark').not.toBeNull()
    expect(mark!.getAttribute('aria-label')).toBe('being worked on')
    expect(mark!.textContent?.trim()).toBe('○')
  })
})

/* ------------------------------------------------------------------ §6 */

/**
 * 🔴 **§6 is the standing `every-assertion-that-reads-clipped-text.test.ts` records for
 * `WorkingTogether.vue`.** ⛔ It is mounted through `SessionDrawer`, because a band measured
 * outside the column it ships in is a measurement of a box the app never draws — and the column is
 * `--drawer-w-narrow`, which `drawerFit` reaches before it floats the drawer.
 */
describe('§6 · measured ink at the narrowest column the drawer ever takes', () => {
  /**
   * ⚑ **The longest realistic card**, built from the longest thing each field can actually hold:
   * an identity display name at its own cap and a piece's title. (D-016 took the project slug off
   * the card, and the spawn reason off the spawn edge.)
   */
  const longest = (): WhoCalledWhom =>
    answer({
      parent: spawn({
        conversation: 'sess_parent',
        identity: 'default',
        running: 'in-a-window',
      }),
      children: walk(
        [
          spawn({
            conversation: 'sess_pm',
            identity: 'project-manager',
          }),
        ],
        'every-conversation-this-one-spawned',
      ),
      workGivenOut: walk(
        [
          edge({
            to: 'sess_pm',
            toIdentity: 'project-manager',
            label: 'W1.12',
            title:
              'read 540 and 543, draw the first picture of who called whom, and measure the ink',
          }),
        ],
        'every-conversation-this-one-gave-work-to',
      ),
    })

  const roster = [
    identity('default', 'BroBot'),
    identity('project-manager', 'Project manager for slice five'),
  ]

  /**
   * ⚑ **UI-004 · a rail row for every child `longest()` draws**, each with a long state word — whose
   * answer it waits on, named at length — so a chip's word is measured where it can be cut.
   */
  const LONG_WORDS = (): ReadonlyMap<string, RailSays> => {
    const waiting: AgentState = {
      is: 'waiting-on-an-answer',
      from: 'Bartholomew Maximilian Featherstonehaugh',
    }
    const row: RailSays = { facets: facetsOfState(waiting), word: agentStateWords(waiting) }
    return new Map(longest().children.rows.map((child) => [child.conversation, row] as const))
  }

  /**
   * 🔴 **320 px is where this is decided.** `drawerFit` yields 380 → 320 before it floats the
   * drawer, so 320 is the smallest box this band is ever laid out in — a fit at 380 would prove
   * nothing about the state a person reaches by narrowing the window.
   */
  it('🔴 at 320 px, every string is either drawn in full or recoverable from a title', async () => {
    // ⚑ Tall enough for the drawer's host AND the graph's below it — out of view is a cut.
    await page.viewport(1100, 1900)
    const m = await show({
      read: longest(),
      identities: roster,
      press: [],
      width: DRAWER_W_MIN,
      // A card keeps its width in any box, so the box holds both columns: beside a narrower one a
      // person pans to the second.
      graphWidth: 800,
      rail: LONG_WORDS(),
    })
    // ⛔ **Inter is a bundled `@font-face` and loads asynchronously** — a measurement taken before
    // it arrives is the fallback's metrics, which is `drawn.ts`' limit 7.
    await drawnReady()
    const band = m.q('working-together')
    // Assert the four specific hooks stretched by `longest()`: capped tile name, profile
    // slug, direction heading, and piece title. A count cannot identify which is missing
    // ([[a-number-can-survive-the-death-of-its-derivation]]). Sweep graph `TaskList` lines
    // and `GraphNode` names where they draw; sweep the band at the end
    // of `AgentCard`, at the drawer floor.
    const carriers = [...sweep(band), ...sweep(m.graph.q('team-forest'))].filter(
      (c) => c.text.length > 0,
    )
    const hooks = carriers.map((c) => c.cy)
    for (const cy of [
      'cast-tile-name-sess_pm',
      // ⚑ **UI-004** — the chip's profile slug and its state word, under its name, stretched too.
      'cast-tile-profile-sess_pm',
      'cast-tile-word-sess_pm',
      'forest-name',
      'forest-task-number',
      'forest-task-said',
    ]) {
      expect(hooks, `the sweep did not read ${cy}`).toContain(cy)
    }

    expect(m.q('cast-sub-agents').querySelector('.title [title]')?.getAttribute('title')).toBe(
      'Started here',
    )
    const lost = carriers.filter((c) => c.cut !== null && !c.recovered)
    expect(lost.map(describeCarrier), 'ink a person cannot read and cannot recover').toEqual([])
  })

  /**
   * ⛔ **The positive control** — *nothing is lost* is only a measurement if this sensor can see a
   * loss on the same page. ⚑ The piece's title is deliberately longer than the column and
   * carries the whole of itself on its `title`, which is the shipped recoverable pattern (`526`).
   */
  it('⛔ …and the sensor does cut the longest line — the control, with its title beside it', async () => {
    await page.viewport(1100, 1900)
    const m = await show({
      read: longest(),
      identities: roster,
      width: DRAWER_W_MIN,
      graphWidth: TRANSCRIPT_MIN,
    })
    await drawnReady()
    // Use a control that is actually truncated: `cast-work-said` is a two-line clamp
    // (`-webkit-line-clamp: 2`, `--text-4xs`) where this fixture fits, so it cannot prove
    // recovery ([[a-positive-assertion-must-differ-from-the-default]]). The name in a 96px
    // `--tile` at `--text-sm` cannot fit and has its complete text in `title`. A piece’s
    // one-line title on its graph holder’s card similarly retains the full title in the
    // line’s own `title`.
    const title = given(m)[0]!.querySelector<HTMLElement>('[data-cy="forest-task-said"]')
    expect(title, 'the piece drew no title').not.toBeNull()
    assertClippedButTold(title!, 'the piece’s title on its holder’s card')
    // ⚑ And the things a person must be able to read at a glance are NOT cut.
    // ⛔ **`cast-relation`'s property, re-pointed once more** — the *Assigned by it* heading that said
    // which way the work went is gone, because a line beside its recipient's plate says it; ⚑ what
    // must stay legible is the label that names the piece.
    // 🔴 **`540` §0's carrier, and it must be legible to a PERSON.** ⛔ Nesting used to tell two
    // pieces to two conversations of one identity apart; the label beside `data-conversation` does
    // it now, and a label a reader cannot read cannot do half of that job.
    const label = given(m)[0]!.querySelector<HTMLElement>('.tnum')
    expect(label, 'the piece row drew no label').not.toBeNull()
    assertDrawn(label!, 'the piece label that tells two conversations of one identity apart')
    // ⛔ **`cast-root`'s property, re-pointed to `SessionPanel`** — the root line went at `631`
    // (*"there is also 'Ada this conversation' above the children"*) because the big avatar above
    // this band already says which conversation a person is in, by name. ⚑ `show()` mounts the
    // whole drawer, so that name is in this tree and this is the same assertion one element up.
    assertDrawn(m.q('session-bot-name'), 'the name of the conversation this panel is about')
  })

  /** ⚑ **The band does not push the column sideways**, at either width the drawer takes. */
  it('🔴 a short name keeps its whole self beside a long state, at 320 and at 380 — the state gives way under it', async () => {
    const ada = [identity('default', 'BroBot'), identity('project-manager', 'Ada')]
    for (const width of [DRAWER_W_MIN, DRAWER_W_MAX]) {
      await page.viewport(1100, 1900)
      const m = await show({
        read: longest(),
        identities: ada,
        press: [],
        width,
        rail: LONG_WORDS(),
      })
      await drawnReady()
      const name = m.q('cast-tile-name-sess_pm')
      expect(name.textContent?.trim()).toBe('Ada')
      assertDrawn(name, `the name at ${width}px`)
      // The state is on the line under the name, after the profile, and whole on the title of
      // that line.
      const word = m.q('cast-tile-word-sess_pm')
      expect(word.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom - 0.5,
      )
      const line = word.closest('small')!
      expect(line.title).toBe(`project-manager · ${word.textContent?.trim()}`)
      expect(line.title).toContain('Bartholomew Maximilian Featherstonehaugh')
      m.unmount()
    }
  })

  it('⚑ the band never overflows its column on x, at 320 or at 380 — and each chip’s words keep their lines', async () => {
    for (const width of [DRAWER_W_MIN, DRAWER_W_MAX]) {
      const m = await show({
        read: longest(),
        identities: roster,
        press: [],
        width,
        rail: LONG_WORDS(),
      })
      await drawnReady()
      const band = m.q('working-together')
      expect(
        band.scrollWidth,
        `the band overflows a ${width}px column by ${band.scrollWidth - band.clientWidth}px`,
      ).toBeLessThanOrEqual(band.clientWidth)
      // ⚑ **UI-004** — the profile one line, the word at most two, all of it inside its chip.
      const chips = [...band.querySelectorAll<HTMLElement>('.agent-chip')]
      expect(chips.length, 'no chip drawn').toBeGreaterThan(0)
      for (const chip of chips) {
        const id = chip.dataset.conversation
        const copy = chip.querySelector<HTMLElement>('.rail-copy')!
        expect(
          copy.getBoundingClientRect().right,
          `${id}'s words leave the chip`,
        ).toBeLessThanOrEqual(chip.getBoundingClientRect().right + 0.5)
        const line = parseFloat(
          getComputedStyle(copy.querySelector(`[data-cy="cast-tile-name-${id}"]`)!).lineHeight,
        )
        const profile = chip.querySelector<HTMLElement>(`[data-cy="cast-tile-profile-${id}"]`)
        if (profile)
          expect(profile.getBoundingClientRect().height, `${id}'s profile`).toBeLessThan(line * 1.5)
        const word = chip.querySelector<HTMLElement>(`[data-cy="cast-tile-word-${id}"]`)
        expect(word, `${id} says no word`).not.toBeNull()
        expect(word!.getBoundingClientRect().height, `${id}'s word`).toBeLessThan(line * 2.6)
      }
      // ⚑ A row of chips is one height — a chip with more words does not stand taller than its row.
      const tops = new Map<number, number[]>()
      for (const chip of chips) {
        const box = chip.getBoundingClientRect()
        tops.set(Math.round(box.top), [...(tops.get(Math.round(box.top)) ?? []), box.height])
      }
      for (const heights of tops.values()) expect(new Set(heights).size).toBe(1)
      m.unmount()
    }
  })
})

/* ------------------------------------------------------------------ §7 */

describe('§7 · what the band deliberately does not say', () => {
  /**
   * 🔴 **547 F1 · the read carries `running` and not `status`**, and those answer different
   * questions — so a child this app IS running has no face at all. ⛔ Drawn as `081`'s faceless
   * plate rather than guessed at, and pinned here so the day `SpawnEdge` gains a status this test
   * is what says the surface may now say more.
   */
  it('🔴 a running child draws a faceless plate, because nothing on this read says what it is doing', async () => {
    const m = await show({
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_live', running: 'unwatched' })],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    // The child tile keeps `<AgentState v-bind="card.facets">` bound to the same fold. Anchor
    // its hook on the conversation id, so two conversations with one identity still have
    // distinct tile hooks.
    const tile = m.q('cast-tile-name-sess_live').closest<HTMLElement>('li')
    expect(tile, 'the strip drew no tile for sess_live').not.toBeNull()
    expect(tile!.querySelector('[data-cy="agent-unknown"]'), 'the plate has a face').not.toBeNull()
    expect(tile!.querySelector('[data-cy="agent-avatar"]')).toBeNull()
    // 🔴 **…and on the SAME sensor the test below reads**, because a pair that measures one state
    // through the element and the other through `data-doing` is a pair that never compares them.
    // ⛔ `632` shipped three distinct absences so `unknown` could not be read as `idle` a third
    // time (`HO-095` §5.1, `EXT-014` §5); this is the assertion that says they stayed distinct.
    const plate = tile!.querySelector<HTMLElement>('[data-cy="agent-state"]')
    expect(plate?.dataset.doing).toBe('unknown')
    expect(plate?.dataset.doing).not.toBe('idle')
  })

  /**
   * ⚑ **A conversation this app is not running IS given a face**, and it is the roster's own
   * derivation rather than a second one — `not-running` is the host's answer, never `status`.
   * ⚑ **D-017b** — the face is *idle* and wears no ring: it was drawn `ended`, a process fact.
   */
  // ⚑ D-016 · the title's *as the project room draws it* went with the project room.
  it('⚑ …and a conversation this app is not running is drawn idle', async () => {
    const m = await show({
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_done', running: 'not-running' })],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    // ⛔ **631 · the same re-point as the test above** — the card became a tile and the plate came
    // with it, bound to the same `card.facets`. ⚑ **Scoped to the TILE and never to the drawer**:
    // `SessionBot` and the `came-from` row draw `agent-state` too, and a bare `m.q` would hand back
    // whichever of the three is first in the document.
    const tile = m.q('cast-tile-name-sess_done').closest<HTMLElement>('li')
    expect(tile, 'the strip drew no tile for sess_done').not.toBeNull()
    const plate = tile!.querySelector<HTMLElement>('[data-cy="agent-state"]')
    // 🔴 **`idle` here is the HOST's `not-running`, and it is the ONE absence that may say idle.**
    // ⛔ The other two — a conversation in no `WhatIsBeingDone` at all, and one whose recorded
    // status `whatAPlateCanDraw` withholds — both draw `unknown`, which is the test above
    // ([[an-unenumerated-state-counts-as-success]]).
    expect(plate?.dataset.doing).toBe('idle')
    expect(plate?.dataset.being).toBeUndefined()
  })

  /**
   * ⛔ **`509`'s ruled field is nowhere on this band**, because its cadence is longer than the
   * silence window. ⚑ A card that says what a conversation IS without claiming whether it is still
   * alive is a complete card.
   */
  it('⛔ no liveness word of any shape reaches a card', async () => {
    const m = await show({
      read: answer({
        children: walk(
          [
            spawn({ running: 'unwatched' }),
            spawn({ conversation: 'sess_two', running: 'in-a-window' }),
          ],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    const text = m.q('working-together').textContent ?? ''
    for (const word of ['gone quiet', 'silent', 'live for']) {
      expect(text, `the band said “${word}” about a conversation it polls`).not.toContain(word)
    }
  })

  /**
   * 🔴 **One `readAt`, over one aggregate** — `540` MI-19's condition, which `543` met. ⛔ Absent
   * while the newest read answered, however old (D-033: the band is read again on every move
   * of its work), so a band cannot look staler than it is; said for a reading kept after a refusal.
   */
  it('🔴 the age is one moment for all three lists, and absent while the read answered', async () => {
    const fresh = await show({ read: answer({ readAt: NOW - 600_000 }) })
    expect(fresh.all('cast-age')).toHaveLength(0)
    fresh.unmount()

    const old = await show({ answered: false, read: answer({ readAt: NOW - 600_000 }) })
    const line = old.q('cast-age').textContent ?? ''
    expect(line).toContain('10m ago')
    // ⚑ ONE age line, not one per list.
    expect(old.all('cast-age')).toHaveLength(1)
  })

  /** ⛔ **A read for another conversation is the same absence as no read at all.** */
  it('⛔ an answer about a different conversation draws nothing', async () => {
    screenFacts().update({
      reading: {
        conversation: 'sess_somebody_else',
        read: answer({ children: walk([spawn()], 'every-conversation-this-one-spawned') }),
        answered: true,
        atWork: null,
      },
    })
    const m = mount(SessionDrawer as never, drawerProps(), { width: DRAWER_W_MIN, height: 900 })
    expect(m.q('cast-not-read')).toBeTruthy()
    expect(m.all('cast-card')).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ §8 */

/**
 * 🔴 **577 · the band draws BELOW the pane's own answer, and hides nothing** (`EXT-010` §3.2).
 *
 * ⛔ **The complaint about this band: *"it is mostly explanation — two paragraphs about spawned
 * conversations, on a conversation with no children"*, with the remedy *"behind a disclosure, or
 * below"*.** ⚠️ **Measured in this engine at `--drawer-w-narrow` before the change: the band was
 * 330px tall and `session-panel-empty` — the one sentence the pane exists to say — began 551px
 * down.**
 *
 * ⚑ **`577` took *below* rather than the disclosure, and the reason is a completeness signal.**
 * `cast-covers` is `WALK_COVERS`' sentence, and `WorkingTogether.vue`'s own comment says it exists
 * *because the child list is the only one on this band that makes a positive empty claim*. 🔴 In
 * the one state that draws that claim — `answered`, `doubt === null`, `rowsUnread === 0` — every
 * other mark that could qualify it is absent **by construction**, so folding it would have left an
 * unqualified all-clear with its qualifier behind a press.
 *
 * ⛔ **So this block asserts BOTH halves: the order, and that nothing went behind anything.**
 *
 * ## The ordering remains measured after the layout changes
 *
 * ⚠️ *No permissions, questions or proposals are on a card here* came after the list of agents'
 * avatars, and has since been removed. ⛔ **What changed is not the arithmetic — it is what the band IS.**
 * `577` measured a band that opened with two paragraphs about spawned conversations; since `631`
 * its first element is the row of child avatars a person came to the panel to read, and burying
 * those under a sentence about their absence inverts the ask.
 *
 * ⚑ **The 330px/551px measurement stands for the state it was taken in** and is kept above rather
 * than deleted, because it is the cost of this ordering and somebody should be able to find it.
 * ⛔ **What it does NOT cost is an unanswered card being pushed down**: `session-panel-empty` draws
 * only when `bare`, and `bare` is false whenever any section above it has a row — so a permission,
 * a question or a proposal still comes first, which is the half of `577` that was never about
 * ordering the empty state.
 */
describe('§8 · the pane draws no empty answer, and every word of the band is on screen', () => {
  it('⛔ the empty paragraph is gone, and the band follows the top agent', async () => {
    const m = await show({ read: answer({ readAt: NOW - 600_000 }) })
    // The empty “No permissions, questions or proposals are on a card here” section is
    // absent.
    expect(m.all('session-panel-empty')).toEqual([])
    expect(m.host.textContent).not.toContain('are on a card here')
    const band = m.q('working-together')
    expect(band.checkVisibility()).toBe(true)
    expect(m.q('session-bot').getBoundingClientRect().top).toBeLessThan(
      band.getBoundingClientRect().top,
    )
  })

  it('\u26a1 \u2026and nothing the band says is behind a press', async () => {
    const m = await show({ read: answer({ readAt: NOW - 600_000 }) })
    // ⛔ **No disclosure was introduced**, which is the decision this dispatch made rather than an
    // omission — see the describe above. ⚠️ Asserted as an absence AND paired with the reading of
    // every sentence that would have gone behind one.
    expect(m.all('cast-why')).toHaveLength(0)
    expect(m.q('cast-children-empty').checkVisibility()).toBe(true)
    expect(m.q('cast-children-empty').textContent).toContain('No conversations started')
    expect(m.q('cast-children-empty').textContent).toContain(
      'Conversations this agent starts appear here.',
    )
    // ⚑ an answered band says no age, however old: it is read again on every move of its
    // work (D-033). The age line, kept after a refusal, is drawn in the open — see the age test.
    expect(m.all('cast-age')).toHaveLength(0)
    // `cast-covers` and `cast-parent-empty` are absent from the whole mounted drawer. Keep
    // inverted assertions so neither explanation can reappear inside a disclosure elsewhere;
    // a sentence absent from the tree cannot be hidden behind a press.
    expect(m.all('cast-covers'), 'the coverage paragraph came back').toHaveLength(0)
    expect(m.all('cast-parent-empty'), 'the parent sentence came back').toHaveLength(0)
    expect(m.host.textContent).not.toContain(NOBODY_IN_THIS_APP_SPAWNED_IT)
    expect(m.host.textContent).not.toContain('recorded as having been spawned by this one')
  })
})
