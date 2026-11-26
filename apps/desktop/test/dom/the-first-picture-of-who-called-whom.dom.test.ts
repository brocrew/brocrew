import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import { DRAWER_W_MAX } from '../../src/renderer/src/lib/drawer'
import { NOBODY_IN_THIS_APP_SPAWNED_IT } from '../../src/renderer/src/lib/working-together'
import {
  OPEN_IN_ANOTHER_WINDOW,
  OPEN_THE_CONVERSATION,
} from '../../src/renderer/src/lib/taking-over'
import type { SpawnEdge, WhoCalledWhom } from '../../src/shared/who-called-whom'
import type { WhatIsBeingDone } from '../../src/shared/what-is-being-done'
import { META } from './harness'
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
  type Shown,
  show,
} from './who-called-whom-picture.fixture'

/**
 * 🔴 **547 · the first picture of who called whom** — `540` §7 slice 1's renderer half, drawn in a
 * real engine at the widths the drawer really takes.
 *
 * ## ⛔ Why every assertion here fails on `main` as of `1ea784ce`
 *
 * ⚠️ **`543` built `RuntimeHost.whoCalledWhom` and NOTHING drew it.** The first tab's body was the
 * bot, the open rows and a sentence pointing at the Work tab; there is no `[data-cy="working-together"]`
 * in that build, so §1 below cannot find its band and every card query returns null. ⛔ **A read
 * with no reader is a read whose shape nobody has tested against a person**, which is what §7 is
 * about — the fields `543` did not carry, measured rather than argued.
 *
 * ## 🔴 §0 is the whole reason `543` exists, and it is standing rule 12
 *
 * ⛔ **TWO conversations of the SAME identity**, which is the case a slug cannot tell apart: v2.8's
 * own reason for making a card a CONVERSATION — *"a role-first list merges distinct conversations
 * made from one identity"* — and the exact shape `WorkGivenOut.givenToProfile` collapses.
 *
 * ## ⚠️ What this file measures rather than asserts
 *
 * ⛔ **§6 draws the longest realistic card at `--drawer-w-narrow`** — 320px, the narrowest column
 * the drawer is ever laid out in before it floats — and reads the INK with `drawn.ts` rather than
 * `textContent`. ⚑ `530` F1: *"`textContent` is identical whether a browser drew a string or
 * clipped it"*, and four suites were green over a value that had never fitted its column.
 */

afterEach(cleanUp)

/* ------------------------------------------------------------------ §0 */

describe('§0 · the premise — two conversations of one identity', () => {
  /**
   * 🔴 **Standing rule 12, and the case the whole read exists for.** ⛔ One identity, two
   * conversations, both spawned from here — and `WorkGivenOut` can name only the IDENTITY, so a
   * band built on it would draw one row for two different agents doing two different things.
   */
  it('🔴 two children of ONE identity are two tiles with one name and two conversation ids', async () => {
    // ⚑ W4.183 · at the panel's widest, where two cards share a row (one per row toward 360px).
    const m = await show({
      identities: [identity('worker', 'Worker')],
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_a' }), spawn({ conversation: 'sess_b' })],
          'every-conversation-this-one-spawned',
        ),
      }),
      width: DRAWER_W_MAX,
    })

    // 🔴 **631 · a child is a TILE in the strip now** — the card, its name row and its reason line
    // went; what survives is the PROPERTY: one identity, two conversations, two things on screen,
    // each addressed by the conversation it IS.
    const strip = m.q('cast-children-strip')
    const tiles = agentRows(strip)
    expect(tiles).toHaveLength(2)
    const named = [...m.host.querySelectorAll<HTMLElement>('[data-cy^="cast-tile-name-"]')]
    // ⛔ **One NAME**, because there is one identity — which is exactly what makes a slug useless.
    expect(named.map((el) => el.textContent?.trim())).toEqual(['Worker', 'Worker'])
    // ⚑ **Two CONVERSATIONS**, which is the fact `540` measured as missing. ⛔ The id moved off a
    // card's `data-conversation` onto the tile's own `data-cy`, and it is still the only thing on
    // this band that tells these two apart.
    expect(named.map((el) => el.dataset.cy)).toEqual([
      'cast-tile-name-sess_a',
      'cast-tile-name-sess_b',
    ])
    // Measure two boxes side by side. Counting elements cannot distinguish two separate
    // conversations from overlapping chips or a merged presentation behind one name.
    expect(tiles[0]!.checkVisibility()).toBe(true)
    expect(tiles[1]!.checkVisibility()).toBe(true)
    expect(tiles[0]!.getBoundingClientRect().right).toBeLessThanOrEqual(
      tiles[1]!.getBoundingClientRect().left,
    )
  })

  /**
   * ⛔ **The same identity on both ends of one piece of work**, which is the other half of `543`
   * §0: the work row names the recipient CONVERSATION, so two tasks to two conversations of one
   * identity nest under two cards rather than one.
   */
  it('⛔ work to two conversations of one identity names the conversation it was given to', async () => {
    const m = await show({
      identities: [identity('worker', 'Worker')],
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_a' }), spawn({ conversation: 'sess_b' })],
          'every-conversation-this-one-spawned',
        ),
        workGivenOut: walk(
          [
            edge({ piece: 'work_a', label: 'W1.1', to: 'sess_a', title: 'the first half' }),
            edge({ piece: 'work_b', label: 'W1.2', to: 'sess_b', title: 'the second half' }),
          ],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })

    // The work row identifies its recipient conversation through `data-conversation` and a
    // visible piece label. In the graph, each line belongs inside its recipient’s card; the
    // other recipient’s line must be absent from that card.
    const seen: HTMLElement[] = []
    for (const [conversation, label, sentence] of [
      ['sess_a', 'W1.1', 'the first half'],
      ['sess_b', 'W1.2', 'the second half'],
    ] as const) {
      const work = [...piecesOn(kidIn(m, conversation))]
      expect(work.map((el) => el.dataset.conversation)).toEqual([conversation])
      const row = work[0]!
      expect(row.textContent, `${conversation} lost its label`).toContain(label)
      expect(row.textContent, `${conversation} lost its sentence`).toContain(sentence)
      // ⚑ **The line sits in its own recipient's block**, the one the open chip names — the case a
      // slug cannot tell apart, told apart by the conversation the block is.
      expect(rowOf(row)?.dataset.conversation).toBe(conversation)
      seen.push(row)
    }
    expect(seen[0]).not.toBe(seen[1])
    // 🔴 **…and both conversations have a face in the strip**, so the plates and the task lines
    // cannot disagree about how many agents are in this picture.
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ §1 */

describe('§1 · the property — who started it, what it started, and what passed between', () => {
  it('🔴 the panel draws the parent, this conversation and the child, by conversation id', async () => {
    const m = await show({
      identities: [identity('default', 'BroBot'), identity('project-manager', 'Project manager')],
      read: answer({
        parent: spawn({
          conversation: 'sess_parent',
          identity: 'default',
          running: 'in-a-window',
        }),
        children: walk(
          [spawn({ conversation: 'sess_pm', identity: 'project-manager' })],
          'every-conversation-this-one-spawned',
        ),
        workGivenOut: walk(
          [edge({ to: 'sess_pm', toIdentity: 'project-manager' })],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })

    expect(m.q('working-together')).toBeTruthy()

    // 🔴 **631 · the parent is drawn ABOVE the big avatar now, not in this band.** ⛔ The band's own
    // copy was removed once the row carried every fact it had — see `WorkingTogether`'s note where
    // it stood. ⚑ `show()` mounts the whole `SessionDrawer`, so the row is in this tree and these
    // are the same assertions re-pointed rather than dropped.
    expect(m.all('cast-parent-name'), 'the band stopped drawing the parent').toHaveLength(0)
    expect(m.q('came-from-name').textContent?.trim()).toBe('BroBot')
    // ⚑ **D-016 · the parent row carries no reason and no age** — the spawn edge says only who
    // started whom (the brief is the piece's own row), so the `came-from-reason` and
    // `came-from-since` hooks went with `spawnReason` and `spawnedAt`.
    // 🔴 **631 · the root line is gone and its job moved one element up.** ⛔ It said *this
    // conversation* above the children; the big avatar says WHO this conversation is, with a plate
    // and a name rather than in words. ⚑ Re-pointed rather than dropped — `show()` mounts the
    // whole `SessionDrawer`, so the bot is in this tree.
    const bot = m.q('session-bot')
    expect(bot.querySelector('[data-cy="session-bot-name"]')?.textContent?.trim()).toBe('BroBot')
    // ⚠️ **…and the picture is read top to bottom, in PIXELS** — who called it, this conversation,
    // then what it called. ⚑ **UI-006 (F045)** — the way UP is its own row at the top of the
    // panel, above the card and outside the card's scroller: never in the card, never below it.
    const band = m.q('working-together')
    const up = m.q('panel-came-from')
    expect(bot.contains(up), 'the way up is still in the card’s header').toBe(false)
    expect(up.getBoundingClientRect().bottom).toBeLessThanOrEqual(bot.getBoundingClientRect().top)
    // ⛔ The pair: the band is inside the card's scroller, and the way up is not.
    expect(band.closest('[data-cy="panel-body"]'), 'the band left the scroller').not.toBeNull()
    expect(up.closest('[data-cy="panel-body"]'), 'the way up scrolls away').toBeNull()
    expect(bot.getBoundingClientRect().top).toBeLessThan(band.getBoundingClientRect().top)
    // 🔴 **631 · the child is a TILE, addressed by its conversation** — the card and its name row
    // were replaced, the id and the name were not.
    expect(m.q('cast-tile-name-sess_pm').textContent?.trim()).toBe('Project manager')
    // Read the profile on its graph card.
    expect(kidIn(m, 'sess_pm').querySelector('[data-cy="forest-slug"]')?.textContent?.trim()).toBe(
      'project-manager',
    )
    // ⛔ **The recipient is not drawn twice** (v2.8 §01) — it was spawned AND given work, and that
    // is ONE tile plus one task line naming it, never a second tile minted from the work edge.
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(1)
    const work = given(m)
    expect(work).toHaveLength(1)
    expect(work[0]!.dataset.conversation).toBe('sess_pm')
    // ⚑ The line sits under its recipient's node, rather than naming it again.
    expect(rowOf(work[0]!)?.dataset.conversation).toBe('sess_pm')
  })

  /*
   * Given-out work is drawn on each holder’s forest card
   * (`who-called-whom-as-generations.dom.test.ts` §4). `TaskList`’s latest-three limit,
   * earlier count, and Markdown stripping are tested at its actual mount in
   * `the-list-keeps-its-own-count-and-its-own-words.dom.test.ts`.
   */

  /**
   * Every strip chip opens its agent’s conversation, moving down one level; the card’s ↑
   * moves up. The right panel displays only the current agent’s card.
   */
  it('🔴 every agent is a chip, and a press opens that agent’s conversation', async () => {
    const press: string[] = []
    const m = await show({
      press,
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_quiet' }), spawn({ conversation: 'sess_busy' })],
          'every-conversation-this-one-spawned',
        ),
        workGivenOut: walk([edge({ to: 'sess_busy' })], 'every-conversation-this-one-gave-work-to'),
      }),
    })
    const chips = agentRows(m.q('cast-children-strip'))
    expect(
      chips.map((one) => one.querySelector('[data-cy^="cast-tile-name-"]')?.textContent),
    ).toEqual(['worker', 'worker'])
    // ⚑ Each chip draws its small plate.
    for (const chip of chips) expect(chip.querySelector('[data-cy="agent-plate"]')).toBeTruthy()
    const chip = chips[1]!.querySelector<HTMLElement>('.agent-chip[role="button"]')!
    expect(chip.tabIndex).toBe(0)
    chip.click()
    expect(press).toEqual(['sess_busy'])
    chip.focus()
    expect(document.activeElement).toBe(chip)
    await userEvent.keyboard('{Enter}')
    expect(press).toEqual(['sess_busy', 'sess_busy'])
    await userEvent.keyboard(' ')
    expect(press).toEqual(['sess_busy', 'sess_busy', 'sess_busy'])
    // ⛔ …and no card opens under the strip: the panel is this agent's card alone.
    expect(m.drawer.host.querySelectorAll('.agent')).toHaveLength(0)
    expect(m.drawer.all('session-bot')).toHaveLength(1)
  })

  it('⚑ THE CONTROL — with nothing above the drawer to open one, a chip is not a control', async () => {
    const m = await show({
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_a' }), spawn({ conversation: 'sess_b' })],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    const chips = agentRows(m.q('cast-children-strip'))
    expect(chips).toHaveLength(2)
    for (const chip of chips) {
      expect(chip.querySelector('button')).toBeNull()
      const control = chip.querySelector<HTMLElement>('.agent-chip')!
      expect(control).not.toBeNull()
      expect(control.getAttribute('role')).toBeNull()
      expect(control.getAttribute('tabindex')).toBeNull()
      expect(control.tabIndex).toBe(-1)
      expect(control.matches('button, a[href], input, select, textarea, summary')).toBe(false)
    }
  })

  it('🔴 a tile draws the big avatar’s facts as it does: the plate, and beside it the name, profile and word', async () => {
    const m = await show({
      identities: [identity('project-manager', 'Project manager')],
      read: answer({
        children: walk(
          [spawn({ conversation: 'sess_pm', identity: 'project-manager' })],
          'every-conversation-this-one-spawned',
        ),
      }),
    })
    const box = (el: Element | null | undefined): DOMRect => {
      expect(el, 'a fact the order is read over was not drawn').toBeTruthy()
      return el!.getBoundingClientRect()
    }
    const words = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    /**
     * The plate sits on the left. Beside it, the name and profile share a line, with the
     * state word underneath.
     */
    const laidOut = (block: Element): void => {
      const plate = box(block.querySelector('[data-cy="agent-plate"]'))
      const name = box(block.querySelector('[data-cy="session-bot-name"]'))
      const profile = box(block.querySelector('[data-cy="session-bot-profile"]'))
      const word = box(block.querySelector('[data-cy="session-bot-word"]'))
      expect(plate.right, 'the name is not beside the plate').toBeLessThanOrEqual(name.left)
      expect(name.right, 'the profile is not after the name').toBeLessThanOrEqual(profile.left)
      expect(name.bottom, 'the word is not under the name').toBeLessThanOrEqual(word.top + 1)
    }

    const bot = m.q('session-bot')
    laidOut(bot)

    // The descendant’s forest card in the graph draws its plate on the left, its name beside
    // it, and under the name its profile, then its standing in words on the same line.
    const node = kidIn(m, 'sess_pm')
    const plate = box(node.querySelector('[data-cy="agent-plate"]'))
    const name = box(node.querySelector('[data-cy="forest-name"]'))
    const profile = box(node.querySelector('[data-cy="forest-slug"]'))
    const word = box(node.querySelector('[data-cy="forest-says"]'))
    expect(plate.right, 'the name is not beside the plate').toBeLessThanOrEqual(name.left)
    expect(name.bottom, 'the profile is not under the name').toBeLessThanOrEqual(profile.top + 1)
    // The standing follows the profile: beside it when the line has room, else wrapped under it.
    if (Math.abs(word.top - profile.top) < 1) {
      expect(profile.right, 'the word is not after the profile').toBeLessThanOrEqual(word.left)
    } else {
      expect(word.top, 'the word is not under the profile').toBeGreaterThanOrEqual(
        profile.bottom - 1,
      )
    }
    // ⚑ D-016 · the profile alone: the project that followed it went with projects.
    expect(words(node.querySelector('[data-cy="forest-slug"]')!)).toBe('project-manager')
  })

  /**
   * 🔴 **632 · the PARENT wears a state too, and until now nothing said so.**
   *
   * ⛔ **Found by verifying `632 M8` RED and getting GREEN.** That row strips `atWork` from the
   * parent's card — *"a band where only half the rows can speak is the half-fix `547` already
   * shipped"* — and every test in this tree passed with it applied, because `631` moved the parent
   * out of the band and into `SessionPanel` and no assertion followed it there. ⚑ A row no
   * mutation can kill is a row carrying no rule ([[a-line-no-mutation-can-kill-is-not-carrying-its-rule]]).
   *
   * Show the reason and age at the top-level agent; a plate that always answers `unknown`
   * cannot convey the available state.
   */
  it('🔴 the parent’s own plate says what the parent is doing, not `unknown`', async () => {
    const doing: WhatIsBeingDone = {
      readAt: NOW,
      conversations: [
        {
          conversation: 'sess_parent',
          identity: 'default',
          told: { said: 'an-activity', phase: 'thinking', detail: null },
          status: 'working',
          streaming: false,
          since: NOW - 30_000,
          context: null,
        },
      ],
    }
    const seen = (over: Partial<Shown> = {}) =>
      show({
        identities: [identity('default', 'BroBot')],
        read: answer({
          parent: spawn({
            conversation: 'sess_parent',
            identity: 'default',
            running: 'in-a-window',
          }),
        }),
        ...over,
      })

    const told = await seen({ atWork: doing })
    const plate = told.q('panel-came-from').querySelector<HTMLElement>('[data-cy="agent-state"]')
    expect(plate, 'the parent row drew no plate at all').not.toBeNull()
    // ⛔ **The reading reaches the PARENT's card**, through `parentCardOf` — the one derivation
    // `SessionPanel` and the band share, so the row above the avatar and the strip below it can
    // never disagree about a conversation both are looking at.
    expect(plate!.dataset.doing, 'the parent is drawn as though nothing were known').toBe(
      'thinking',
    )
    expect(
      plate!.querySelector('[data-cy="agent-avatar"]'),
      'a known state drew no face',
    ).not.toBeNull()
    told.unmount()

    // 🔴 **The control, and it is the same mount one fact over** (standing rule 3): with NO reading
    // the same parent wears the faceless ring, so the green above is a fact about `atWork` and not
    // about a component that draws `thinking` for everybody.
    const untold = await seen({ atWork: null })
    const cold = untold.q('panel-came-from').querySelector<HTMLElement>('[data-cy="agent-state"]')
    expect(cold!.dataset.doing).toBe('unknown')
    // Missing state reads `unknown`, never `idle`; absence cannot establish inactivity.
    expect(cold!.dataset.doing).not.toBe('idle')
    expect(cold!.querySelector('[data-cy="agent-unknown"]')).not.toBeNull()
  })

  /**
   * ⚑ **Work RECEIVED does not make a child**, which is v2.8's `handoff-worker` state and `540`
   * §5's measurement: a leaf with a task is still a leaf.
   */
  it('⚑ work this conversation was GIVEN draws no child branch', async () => {
    const m = await show({
      read: answer({
        workTakenIn: walk(
          [edge({ from: 'sess_parent', fromIdentity: 'default', to: META.sessionId })],
          'every-piece-of-work-this-one-was-given',
        ),
      }),
    })
    // 🔴 **631 · a leaf with a task is still a leaf** — no tile in the strip, and no piece on a
    // holder's card in the graph. ⛔ The strip is ABSENT rather than empty when there is no child.
    expect(m.all('cast-children-strip'), 'work received drew a child tile').toHaveLength(0)
    expect(given(m), 'work received drew a given-out row').toHaveLength(0)
    // ⛔ **The work itself is still on the band, in the other list** — `cast-taken-in`'s section
    // became `cast-taken`, one line per piece, and each line carries the GIVER's conversation.
    expect(m.q('cast-taken').textContent).toContain('W1.4')
    const taken = m.all('cast-taken-work')
    expect(taken).toHaveLength(1)
    expect(taken[0]!.dataset.conversation).toBe('sess_parent')
    // The heading conveys work direction because both lists share row markup. On the agent
    // card, it is “Current task”.
    expect(m.q('cast-taken-heading').textContent?.trim()).toBe('Current task')
    // ⛔ …and the empty child list still says what it is, rather than being hidden by the work.
    expect(m.q('cast-children-empty').textContent).toContain('No conversations started')
    expect(m.q('cast-children-empty').textContent).toContain(
      'Conversations this agent starts appear here.',
    )
  })
})

/* ------------------------------------------------------------------ §2 */

describe('§2 · the three empties, and none of them is “0 spawned”', () => {
  /** ⚑ **A complete, empty child list** — the only state that may draw the sentence. */
  it('⚑ a complete empty list says No conversations started, and says it once', async () => {
    const m = await show({ read: answer() })
    expect(m.q('cast-children-empty').textContent).toContain('No conversations started')
    expect(m.q('cast-children-empty').textContent).toContain(
      'Conversations this agent starts appear here.',
    )
    expect(m.all('cast-children-doubt')).toHaveLength(0)
    expect(m.all('cast-children-short')).toHaveLength(0)
    expect(m.q('working-together').textContent).not.toContain('0 spawned')
  })

  /**
   * ⛔ **An ABSENT relationship read** — `no-such-conversation`, which `543` made the lineage half's
   * own word. ⚠️ Different copy, and the empty sentence is withheld.
   */
  it('⛔ a read that could not look says so, and never draws the empty sentence', async () => {
    const m = await show({
      read: answer({
        children: walk<SpawnEdge>([], 'no-such-conversation'),
      }),
    })
    expect(m.all('cast-children-empty')).toHaveLength(0)
    expect(m.q('cast-children-doubt').textContent).toContain('Conversation details unavailable')
    // ⚑ …and it is the LIST's doubt, not the read's: the round trip answered perfectly well.
    expect(m.all('cast-refusal')).toHaveLength(0)
    // ⚑ **And the parent's absence is withheld with it** — one read, one doubt.
    expect(m.all('cast-parent-empty')).toHaveLength(0)
  })

  /** ⛔ **An INCOMPLETE list** — a half-written spawn the walk refused and counted. */
  it('⛔ an incomplete list is short by a number, and still not empty', async () => {
    const m = await show({
      read: answer({
        children: walk([spawn()], 'every-conversation-this-one-spawned', { rowsUnread: 2 }),
      }),
    })
    expect(m.all('cast-children-empty')).toHaveLength(0)
    expect(m.q('cast-children-short').textContent).toContain('2 rows could not be read')
    // 🔴 **631 · "still not empty" is measured on the STRIP now** — the child cards went and the
    // row of medium plates replaced them, so the one child the walk DID read is a tile rather than
    // a card. ⚑ Read by NAME as well as counted: a strip holding one empty `<li>` satisfies a
    // count and says nothing about the conversation behind it.
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(1)
    expect(m.q('cast-tile-name-sess_child').textContent?.trim()).toBe('worker')
  })

  /**
   * ⚠️ **A read that did not answer keeps the cards it had, keeps its own moment, and says so ONCE
   * at that moment's anchor** — v2.8 §06, and `547` §3.3.
   *
   * ⛔ **Once is the assertion.** `answered` is one boolean over one round trip, so all three lists
   * are in doubt together; a band that said it per list would draw three blocks for one fact.
   */
  it('⚠️ a refused read keeps its cards and its timestamp, and says so ONCE at the read’s anchor', async () => {
    const m = await show({
      answered: false,
      read: answer({
        readAt: NOW - 600_000,
        children: walk([spawn()], 'every-conversation-this-one-spawned'),
        workGivenOut: walk([edge()], 'every-conversation-this-one-gave-work-to'),
        workTakenIn: walk([edge({ to: META.sessionId })], 'every-piece-of-work-this-one-was-given'),
      }),
    })
    // 🔴 **631 · what a refused read KEEPS is the strip and the two task lists** — the cards went,
    // the reading did not, so every surface the band still has is drawn from the last answer.
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(1)
    expect(m.q('cast-tile-name-sess_child').textContent?.trim()).toBe('worker')
    expect(given(m)).toHaveLength(1)
    expect(m.all('cast-taken-work')).toHaveLength(1)
    expect(m.all('cast-refusal')).toHaveLength(1)
    expect(m.q('cast-refusal').textContent).toContain("Couldn't refresh")
    // ⛔ **And not once per list** — three lists, one sentence. ⚠️ **Only the CHILD list's doubt is
    // asserted now**: `cast-given-doubt` and `cast-taken-doubt` are hooks `631` deleted with the two
    // work sections, and an absence asserted over markup nothing renders is a rail nothing reaches.
    // ⚑ `cast-children-doubt` is still drawn by this band, so this one can still fail.
    expect(m.all('cast-children-doubt')).toHaveLength(0)
    // ⚑ **The kept moment is the read's OWN**, not the moment of the refusal.
    expect(m.q('cast-age').textContent).toContain('10m ago')
    expect(m.all('cast-children-empty')).toHaveLength(0)
  })

  /**
   * 🔴 **A list that read NO rows because it could not read any of them.** ⛔ This is the state a
   * mutation walked through: `rows.length === 0` is true, and without the fourth condition on
   * {@link ListCoverage.count} the band draws *No conversations started* over a walk that refused
   * every row it had. ⚠️ `452` §5.1's forbidden sentence, reached from the other side.
   */
  it('🔴 a list that could not read ANY of its rows is not an empty list', async () => {
    const m = await show({
      read: answer({
        children: walk<SpawnEdge>([], 'every-conversation-this-one-spawned', { rowsUnread: 3 }),
      }),
    })
    expect(m.all('cast-children-empty')).toHaveLength(0)
    expect(m.q('cast-children-short').textContent).toContain('3 rows could not be read')
    expect(m.q('working-together').textContent).not.toContain('No conversations started')
  })

  /**
   * ⛔ **And a refused read with no rows is not an empty list either** — the same sentence, reached
   * through the refusal rather than through an unread row.
   */
  it('⛔ a refused read holding no cards still never says No conversations started', async () => {
    const m = await show({ answered: false, read: answer() })
    expect(m.all('cast-children-empty')).toHaveLength(0)
    // 🔴 **The positive control, and `631` had emptied it.** ⛔ With `cast-refusal` unrendered this
    // band draws NOTHING in this state — no strip, no task list, no empty sentence, no age — so the
    // line above was passing over a blank `<section>` rather than over a withheld claim.
    // ⚑ Reading the refusal's own words is what makes the absence above a measurement.
    expect(m.q('cast-refusal').textContent).toContain("Couldn't refresh")
  })

  /** ⛔ **Nothing read at all** is not an empty band and not a spinner. */
  it('⛔ nothing read yet draws one line and no list treatment at all', async () => {
    const m = await show({ read: null })
    expect(m.q('cast-not-read').textContent).toContain('Conversation details unavailable')
    expect(m.all('cast-children-empty')).toHaveLength(0)
    expect(m.all('cast-children-doubt')).toHaveLength(0)
    expect(m.all('cast-root')).toHaveLength(0)
  })

  /**
   * With no parent, draw no parent row above the big avatar and no explanatory sentence. Pair
   * this with the same read carrying a parent, then assert the row appears. That positive
   * proves the row is withheld rather than never built. `WorkingTogetherView.parentEmpty`
   * retains the internal claim but no template reads it.
   */
  it('⚑ a conversation nothing spawned draws no parent row, and never the removed sentence', async () => {
    const m = await show({ read: answer() })
    expect(m.all('cast-parent-empty'), 'the band stopped drawing the sentence').toHaveLength(0)
    expect(m.q('working-together').textContent).not.toContain(NOBODY_IN_THIS_APP_SPAWNED_IT)
    expect(m.all('panel-came-from'), 'nothing spawned it, so no row is drawn').toHaveLength(0)
    m.unmount()

    // 🔴 **The control, trapped the way the subject is** — one field on the same read, mounted the
    // same way, and the row is there.
    const withParent = await show({
      identities: [identity('default', 'BroBot')],
      read: answer({ parent: spawn({ conversation: 'sess_parent', identity: 'default' }) }),
    })
    expect(withParent.q('came-from-name').textContent?.trim()).toBe('BroBot')
  })
})

/* ------------------------------------------------------------------ §3 */

describe('§3 · four children, no fact about where any of them is, and the press is a task row', () => {
  const four = (): WhoCalledWhom =>
    answer({
      children: walk(
        [
          spawn({ conversation: 'sess_recording', running: 'not-running' }),
          spawn({ conversation: 'sess_unwatched', running: 'unwatched' }),
          spawn({ conversation: 'sess_here', running: 'in-a-window' }),
          spawn({ conversation: 'sess_elsewhere', running: 'in-a-window' }),
        ],
        'every-conversation-this-one-spawned',
      ),
    })

  /**
   * ## ⛔ 631 · the state SENTENCE went with the child cards, and that half is GONE
   *
   * ⚠️ **No navigation state is drawn on this band.** A child is a plate and a name in
   * `cast-children-strip`.
   *
   * ⚑ **D-017b · and the fold carries none of the four either** since the Spawn path strip went
   * (`fe00a6a5`): *this app is not running it*, *not open in any window* and *open in this window* were process
   * facts (`05` rule 5), and *open in another window* had no reader left. ⛔ What is pinned is that
   * none of them is drawn — the third and the fourth share `running: 'in-a-window'`, and the band
   * says nothing that would tell them apart.
   */
  it('🔴 four children of one identity are four tiles; the band draws no state of any of them', async () => {
    const m = await show({ read: four(), press: [] })

    // ⚑ **Four conversations of ONE identity are four tiles** — §0's property at this fixture.
    expect(
      ['sess_recording', 'sess_unwatched', 'sess_here', 'sess_elsewhere'].map((conversation) =>
        m.q(`cast-tile-name-${conversation}`).textContent?.trim(),
      ),
      'the strip merged conversations that share an identity',
    ).toEqual(['worker', 'worker', 'worker', 'worker'])

    // ⛔ **The loss, asserted rather than assumed** — by hook AND by the words themselves, so a
    // state sentence re-added under another `data-cy` fails here too.
    expect(m.all('cast-card-state'), 'the band drew a state word again').toHaveLength(0)
    for (const word of [
      OPEN_IN_ANOTHER_WINDOW,
      'this app is not running it',
      'not open in any window',
      'open in this window',
    ])
      expect(m.q('working-together').textContent, `the band drew "${word}"`).not.toContain(word)
  })

  /**
   * ⛔ **`118`'s rule, twice.** *open in another window* has no press because this app has no verb
   * for it (`106`); *this app is not running it* has none because `543`'s read carries neither
   * `reopenRefusal` nor `hasTranscript` — **547 F2**.
   *
   * ## 🔴 631 · the per-card press went with the cards, and the RULE did not die with it
   *
   * Every offered press is a task row naming a conversation, independent of that
   * conversation’s navigation state. Assert the band’s actual population rather than the
   * removed `pressableAs` path.
   */
  it('⛔ every press opens the conversation it names — a task line and a chip alike', async () => {
    const opened: string[] = []
    const m = await show({
      press: opened,
      read: answer({
        children: four().children,
        workGivenOut: walk(
          [
            edge({ piece: 'work_watch', label: 'W1.1', to: 'sess_unwatched' }),
            edge({ piece: 'work_here', label: 'W1.2', to: 'sess_here' }),
          ],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })

    // ⛔ **Two tasks, each on its own recipient's card** — the card's press opens that recipient
    // (the forest's one press, on every card), and the piece names it (`540` §0's property, by
    // `data-conversation`).
    const lines: HTMLElement[] = []
    for (const conversation of ['sess_unwatched', 'sess_here'])
      lines.push(...piecesOn(kidIn(m, conversation)))
    expect(lines.map((el) => el.dataset.conversation)).toEqual(['sess_unwatched', 'sess_here'])
    expect(lines.map((el) => rowOf(el)?.querySelector('[data-cy="forest-open"]')?.tagName)).toEqual(
      ['BUTTON', 'BUTTON'],
    )

    // Each of the four chips opens its own conversation, whatever that conversation’s state.
    const strip = m.q('cast-children-strip')
    expect(agentRows(strip)).toHaveLength(4)
    const controls = strip.querySelectorAll<HTMLElement>('.agent-chip[role="button"]')
    expect(controls).toHaveLength(4)
    for (const chip of controls) {
      expect(chip.tabIndex).toBe(0)
      chip.click()
    }
    expect(opened).toEqual(['sess_recording', 'sess_unwatched', 'sess_here', 'sess_elsewhere'])

    // ⛔ **And the words of the old press are not on this band at all** — the one press's words are
    // the Graph's, which is where they are measured. ⚑ **D-017b** — *Take it over and open it* went
    // with the fork; *Open the conversation* is the one press's.
    const band = m.q('working-together').textContent ?? ''
    expect(band).not.toContain('Take it over and open it')
    expect(band).not.toContain(OPEN_THE_CONVERSATION)
  })

  /**
   * ⚑ **631 · the press is the task row now**, and the property is untouched: it NAMES a
   * conversation to the screen and performs nothing itself — rule 18, *an act is reported when it
   * is recorded*, and this surface records nothing.
   *
   * ⛔ **Both directions, because the two lists point opposite ways.** The strip's chip names the
   * conversation the work was given TO; a taken line names the one it came FROM, the only id that
   * row knows (`piece.from`).
   */
  it('⚑ the press names the conversation and does nothing itself', async () => {
    const pressed: string[] = []
    const m = await show({
      press: pressed,
      read: answer({
        children: four().children,
        workGivenOut: walk(
          [edge({ piece: 'work_out', label: 'W1.1', to: 'sess_unwatched' })],
          'every-conversation-this-one-gave-work-to',
        ),
        workTakenIn: walk(
          [edge({ piece: 'work_in', label: 'W2.7', from: 'sess_parent', to: META.sessionId })],
          'every-piece-of-work-this-one-was-given',
        ),
      }),
    })

    // The recipient’s chip opens its conversation; in the graph, its card provides the
    // corresponding press.
    m.q('cast-children-strip')
      .querySelector<HTMLElement>('[role="button"][data-conversation="sess_unwatched"]')!
      .click()
    await nextTick()
    expect(pressed).toEqual(['sess_unwatched'])

    // ⛔ **Nothing moved** — the piece is where it was, on its recipient's card.
    expect(given(m).map((row) => row.dataset.conversation)).toEqual(['sess_unwatched'])
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(4)

    // ⚑ **The other direction names the GIVER**, which is the only id that row knows.
    m.q('cast-taken-work').click()
    await nextTick()
    expect(pressed).toEqual(['sess_unwatched', 'sess_parent'])
  })

  /**
   * 🔴 **Order a person reads, measured in PIXELS rather than in source order** — v2.8 §03's own
   * method, kept, over the order `631` actually ruled.
   *
   * ## ⛔ What died with the child cards, said plainly
   *
   * ⚠️ **There is no longer a press that changes ownership and a press that does not.** The card's
   * *Take it over* and *Open the conversation* went with the cards; ONE press is left — the task
   * row — and `506`'s door claims the conversation before it selects it, so that row IS the
   * ownership-changing press and has no *below* twin to be ordered against.
   *
   * Read the required ordering from engine boxes, catching a template that puts the strip
   * after tasks. `show()` mounts the whole `SessionDrawer`, so the `SessionPanel` parent row
   * above the avatar is measured too.
   */
  it('🔴 the order a person reads is the order 631 ruled, measured in pixels', async () => {
    const m = await show({
      press: [],
      read: answer({
        parent: spawn({ conversation: 'sess_parent', identity: 'default' }),
        children: four().children,
        workGivenOut: walk(
          [edge({ piece: 'work_out', label: 'W1.1', to: 'sess_unwatched' })],
          'every-conversation-this-one-gave-work-to',
        ),
        workTakenIn: walk(
          [edge({ piece: 'work_in', label: 'W2.7', from: 'sess_parent', to: META.sessionId })],
          'every-piece-of-work-this-one-was-given',
        ),
      }),
    })

    const top = (cy: string): number => m.q(cy).getBoundingClientRect().top

    // ⛔ **Where it CAME FROM is the way up, at the top of the panel** — UI-006 (F045), where 631
    // had put the row above the big avatar: never below the agent it is about.
    expect(top('panel-came-from'), 'the way up fell below the big avatar').toBeLessThan(
      m.q('session-bot').getBoundingClientRect().bottom,
    )
    // Draw the agent first, with its Current task beneath it.
    expect(top('session-bot'), 'what it was given rose above the big avatar').toBeLessThan(
      top('cast-taken-heading'),
    )
    expect(top('cast-taken-heading')).toBeLessThan(top('cast-taken'))
    // ⚑ **…and the children are immediately below it** — *"the children should be immediately
    // below the parent."*
    expect(top('session-bot'), 'the strip rose above the big avatar').toBeLessThan(
      top('cast-children-strip'),
    )
    // Each descendant’s graph card draws its plate before the work given to it. The forest
    // piece is one line beneath its holder’s plate.
    const line = given(m)[0]!
    const plate = rowOf(line)?.querySelector<HTMLElement>('[data-cy="agent-plate"]')
    expect(plate, 'the task line sits under no kid').toBeTruthy()
    expect(plate!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      line.getBoundingClientRect().top,
    )
  })

  /**
   * ⛔ **No caller, no control** — a drawer with no screen above it offers nothing (`118`).
   *
   * ## 🔴 631 · the one assertion in §3 that is a REGRESSION rather than a re-point
   *
   * ⚠️ **`WorkingTogether` still declares `canOpen` and no longer reads it.** The old per-card
   * press was drawn through `pressableAs(card, canOpen)`; the task row that replaced it is a
   * `<button>` under `v-if="view.tasks.length"` alone — so a band whose screen supplied no `goTo`
   * draws a control whose click reaches `cast.goTo.value?.(…)` and does nothing. ⛔ **That is the
   * shape `SessionPanel`'s own comment calls *the thing this codebase keeps deleting*.**
   *
   * 🔴 **Written to the RULE and not to the build**, and two prose claims say the rule is in force:
   * `TheCast.goTo`'s docblock — *"a band draws NO press while it is null"* — and `RuntimeScreen`'s
   * *"while this is null the band draws no press at all"*. ⚑ `TaskList` is the shape that honours
   * it: `<component :is="pressable(one) ? 'button' : 'span'">` under one class.
   */
  it('⛔ with nothing able to act, no press is drawn at all', async () => {
    const m = await show({
      read: answer({
        children: four().children,
        workGivenOut: walk(
          [edge({ piece: 'work_out', label: 'W1.1', to: 'sess_unwatched' })],
          'every-conversation-this-one-gave-work-to',
        ),
      }),
    })

    // ⛔ **Nothing that opens a conversation anywhere in the band** — not a task row, not a chip (a
    // chip opens its conversation since 2026-09-30, so it is held to the rule).
    expect(
      [...m.q('working-together').querySelectorAll('button')],
      'the band drew a press with no screen above it to act on it',
    ).toEqual([])
    // …and the task and the children are still THERE, which makes this a narrowing and not a blank.
    expect(given(m)).toHaveLength(1)
    expect(agentRows(m.q('cast-children-strip'))).toHaveLength(4)
  })
})

/* ------------------------------------------------------------------ §9 */

/*
 * The right panel shows only the current agent’s card. Its graph shows the immediate parent
 * and children; a child’s own children are one press away on that child’s graph.
 */
