import { noPositiveSays } from '../../src/renderer/src/lib/permission-offer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import WaitingOnYou from '../../src/renderer/src/components/WaitingOnYou.vue'
import {
  contrast,
  luminance,
  mount,
  paintedBackground,
  parseColor,
  show,
  visible,
  permissionButtons,
} from './harness'
import {
  setUp,
  cleanUp,
  travelled,
  settled,
  takenOver,
  NAMED,
  asked,
  ONE,
  onlyAPersons,
  live,
  answerable,
  supply,
  overlay,
  reachable,
  openMore,
} from './persons-queue.fixture'

/**
 * The person's queue beyond its chain and its absences: it is on paper where it is drawn, it is
 * announced in one channel inside the layer, its decisions say their words in two groups, its
 * answers are reachable in the corner, and the gap says its sentence. The shared fixture is
 * `persons-queue.fixture.ts`.
 */

beforeEach(setUp)
afterEach(cleanUp)

/* ------------------------------------------------------------------- §7 · it is legible where it is drawn */

describe('§7 · paper, not the near-black it would inherit', () => {
  /**
   * 🔴 **The card is PAPER, measured as a luminance and not as an equality.** `OverlayHost` carries
   * `data-chat-theme="light"`, so a token that lost its light value repaints the whole overlay
   * layer near-black — and an assertion that only compared this card to its neighbour would move
   * with it and stay green. ⚑ The paired negative is the same element with the scope flipped.
   */
  it('🔴 the card paints paper in the light scope and near-black outside it', async () => {
    const m = await overlay(1180)
    const card = m.q('persons-queue')
    expect(luminance(paintedBackground(card))).toBeGreaterThan(0.8)

    m.q('overlay-host').setAttribute('data-chat-theme', 'dark')
    expect(luminance(paintedBackground(card))).toBeLessThan(0.2)
    m.q('overlay-host').setAttribute('data-chat-theme', 'light')
    expect(luminance(paintedBackground(card))).toBeGreaterThan(0.8)
  })

  /**
   * 🔴 **The amber word is the PILL token, not the ink one** — the choice this component's
   * docblock is about. In a light scope `--waiting` is `#784f10`, a near-black that reads as ink
   * rather than as a summons; `--waiting-text-label` is the one legible in both.
   *
   * ⛔ **A positive reading of the token, taken inside the scope that redeclares it**, so the
   * assertion differs from both defaults it could fall back to: swapping in `var(--waiting)`
   * fails the equality, and deleting the rule lands on the inherited `--text-soft`, which is
   * neither.
   */
  it('🔴 the person at the end of the chain is amber, through the pill token', async () => {
    const m = await overlay(1180)
    const card = m.q('persons-queue')
    const scope = getComputedStyle(card)
    const label = parseColor(scope.getPropertyValue('--waiting-text-label').trim())
    const ink = parseColor(scope.getPropertyValue('--waiting').trim())
    expect(label, 'the label token did not resolve in this scope').not.toBeNull()
    expect(ink).not.toEqual(label)

    const you = parseColor(getComputedStyle(m.q('persons-queue-you')).color)
    expect(you).toEqual(label)
    expect(you).not.toEqual(ink)
    // ⚠️ **Read inside the scope that redeclares it, never off the root** — the two differ, and
    // that difference is the whole reason the pill token exists.
    expect(scope.getPropertyValue('--waiting').trim()).not.toBe(
      getComputedStyle(document.documentElement).getPropertyValue('--waiting').trim(),
    )
    // ⛔ …and it is legible on the card it sits on.
    expect(contrast(you!, paintedBackground(card))).toBeGreaterThanOrEqual(4.5)
  })

  it('⛔ every row is inside the host, so it is inside the trap and inside the light scope', async () => {
    const m = await overlay(1180)
    const host = m.q('overlay-host')
    expect(host.getAttribute('data-chat-theme')).toBe('light')
    expect(host.contains(m.q('persons-queue-row-sess_worker-7:req_1'))).toBe(true)
  })
})

/* ---------------------------------------------------------- §8 · one channel, inside the layer */

describe('§8 · the announcement is hosted, not carried by a surface drawn twice', () => {
  /**
   * ⛔ **The queue component carries NO live region**, and that is the point: it is drawn in the
   * overlay layer and on Home, and a region inside it would announce everything twice.
   */
  it('⛔ neither copy of the queue declares aria-live, role=status or role=alert', async () => {
    const m = await overlay(1180)
    for (const root of [m.q('persons-queue'), ...m.all('persons-queue-row-sess_worker-7:req_1')]) {
      // ⛔ **The ROOT as well as its descendants.** `querySelectorAll` does not match the element
      // it is called on, so a `role="status"` planted on the `<section>` itself would pass a
      // descendant-only check while announcing the summons a third time.
      expect(root.getAttribute('role')).toBeNull()
      expect(root.getAttribute('aria-live')).toBeNull()
      expect(root.querySelectorAll('[aria-live]')).toHaveLength(0)
      expect(root.querySelectorAll('[role="status"]')).toHaveLength(0)
      expect(root.querySelectorAll('[role="alert"]')).toHaveLength(0)
    }
  })

  /**
   * 🔴 **The channel that can be HEARD from inside a modal**, which the shell's own cannot be:
   * `aria-modal="true"` tells assistive technology to ignore the rest of the document, and the
   * shell's region is outside this host.
   *
   * ⛔ **Present with an empty string before there is anything to say.** A live region inserted
   * into the tree already carrying its text is not reliably announced, so the assertion is that
   * the node exists while the queue is empty and CHANGES when it fills.
   */
  it('🔴 the host carries a polite region that is present, empty, and then speaks', async () => {
    supply([])
    const m = await overlay(1180)
    const region = m.q('overlay-queue-announcement')
    expect(m.q('overlay-host').contains(region)).toBe(true)
    expect(region.getAttribute('role')).toBe('status')
    expect(region.getAttribute('aria-live')).toBeNull()
    expect(region.textContent?.trim()).toBe('')

    supply(ONE)
    await nextTick()
    expect(region.textContent?.trim()).toBe('1 question waiting on you.')

    // ⛔ **Off-screen without being hidden** — `display: none` would take it out of the
    // accessibility tree and announce nothing at all.
    const painted = getComputedStyle(region)
    expect(painted.display).not.toBe('none')
    expect(painted.visibility).not.toBe('hidden')
    expect(region.getBoundingClientRect().width).toBeLessThanOrEqual(1)
  })
})

/* ----------------------------------------- §9 · the population 401 could not see, on screen (403) */

/**
 * 🔴 **403 · a decision only a person can make, drawn where a person would see it.**
 *
 * ⛔ **Two of these claims cannot be made anywhere but here.** That the new line is LEGIBLE in the
 * host's light scope is a paint question — `390` shipped an invisible card by getting exactly this
 * wrong, on this layer, with a token that reads fine in the app's own dark ground. And that a
 * bounded band with two lists in it still bounds the whole of both is a layout question a render
 * test cannot ask.
 */
describe('§9 · a decision, its words, and the two groups', () => {
  const PERMISSION = onlyAPersons({ requestId: 'req_p', askedBy: 'sess_worker-9' })

  it('🔴 the chain is worker → you, with no parent invented in the middle', async () => {
    supply([], { decisions: [PERMISSION] })
    const m = await overlay(1180)
    const hops = [
      ...m.q('persons-queue-chain-sess_worker-9:req_p').querySelectorAll<HTMLElement>(NAMED),
    ].map((el) => el.innerText.trim())
    // ⛔ **Two elements and not three.** `pm-alpha` is the worker's real parent and is on the row
    // it came from; a chain that drew it would name a conversation this app refuses, by rail, to
    // ask. ⚑ The paired positive is §3, where the same relationship gives a question three.
    expect(hops).toEqual(['worker-9', 'you'])
    expect(hops).not.toContain('pm-alpha')
    expect(m.q('persons-queue-chain-sess_worker-9:req_p').getAttribute('aria-label')).toBe(
      'worker-9 waiting on you',
    )
  })

  /**
   * 🔴 **`390`'s finding, on the line `403` adds.** `OverlayHost` carries
   * `data-chat-theme="light"`, so every token in the card resolves to its PAPER value — and the
   * stop lane's heading was invisible until it stopped painting an 8%-alpha tint over the dim
   * backdrop. ⛔ This line is amber, on this layer, and the only way to know it can be read is to
   * measure the ink against what is actually painted behind it.
   */
  it('🔴 the words are legible against what is painted behind them, in the light scope', async () => {
    supply([], { decisions: [PERMISSION] })
    const m = await overlay(1180)
    const says = m.q('persons-queue-says-sess_worker-9:req_p')
    // The category is under the row's more options, so it is read with them open.
    expect(visible(says)).toBe(false)
    await openMore(m, 'sess_worker-9:req_p')
    expect(visible(says)).toBe(true)
    expect(says.innerText.trim()).toBe('a command or file approval, which is a person’s to give')

    const ink = parseColor(getComputedStyle(says).color)
    expect(ink).not.toBeNull()
    const behind = paintedBackground(says)
    const ratio = contrast(ink!, behind)
    expect(ratio, `the refusal sentence reads at ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
    // ⚑ **The control that would have caught `390`**: the near-black app ground is what a
    // TRANSLUCENT card composites to, and the same ink on it fails this bar — so what is being
    // measured is the paint, not a token that happens to be dark. ⛔ And the surface really is
    // opaque paper: a light painted ground is the half `390` shipped without.
    expect(contrast(ink!, [17, 19, 24, 1])).toBeLessThan(4.5)
    expect(luminance(behind), `the card is painted ${show(behind)}`).toBeGreaterThan(0.5)
  })

  /**
   * ⛔ **Legible is not the same claim as AMBER, and the mutation table found the gap** (403).
   *
   * ⚠️ **`var(--waiting)` would pass the contrast bar above.** In the host's light scope it
   * resolves to `#784f10` — a near-black, which on this paper card reads perfectly well and reads
   * as INK. ⛔ So the test that would have caught the wrong token is not a legibility test: it is
   * that this line is in the same colour as the card's own summons marks and NOT in the colour of
   * the body text beside it. ⚑ That is `391`'s pill trio doing the job it exists for, and it is
   * the property `390`'s stop lane was actually about.
   */
  it('🔴 the refusal sentence is in the SUMMONS colour, not in the body ink', async () => {
    supply(ONE, { decisions: [PERMISSION] })
    const m = await overlay(1180)
    const ink = (el: Element): string => getComputedStyle(el).color
    const says = ink(m.q('persons-queue-says-sess_worker-9:req_p'))

    // ⛔ **The same colour the count badge and the mark carry** — one amber family on the card.
    expect(says).toBe(ink(m.q('persons-queue-count')))
    // ⛔ **And NOT the row's own body ink**, which is what a token swap would make it.
    const hop = m.q('persons-queue-chain-sess_worker-9:req_p').children[0]
    expect(hop).toBeDefined()
    expect(says).not.toBe(ink(hop as Element))
    expect(says).not.toBe(ink(m.q('persons-queue-since-sess_worker-9:req_p')))
  })

  /**
   * 🔴 **`403` labelled two GROUPS and `434` took the groups away** (criterion 17: *ordered, with
   * the oldest-blocked first*).
   *
   * ⛔ **A group is a second ordering.** With the rows grouped, a permission a child parked on nine
   * minutes ago sat below a question that became a person's four seconds ago — because of which
   * READER found it. ⚑ So there is one list, and the fact the label carried — which population a
   * row is — is on the row, which is where `PersonsQueueRow.kind` always said it was.
   */
  it('🔴 ONE list, in blocked-since order, with the population on each row', async () => {
    // ⚑ The permission was routed at `NOW`; the question became a person's at `NOW + 30_000`. So
    // the decision is OLDER and, under `403`, was drawn second.
    supply(ONE, { decisions: [PERMISSION] })
    const m = await overlay(1180)
    const lists = [...m.q('persons-queue').querySelectorAll('ol.pq-rows')]
    expect(lists, 'a second list is a second ordering').toHaveLength(1)
    expect(m.all('persons-queue-group-escalated')).toEqual([])
    expect(m.all('persons-queue-group-a-decision')).toEqual([])
    const order = [...m.q('persons-queue').querySelectorAll('.pq-row')].map(
      (el) => (el as HTMLElement).dataset['kind'],
    )
    expect(order).toEqual(['a-decision', 'a-question'])

    // ⛔ **Every row says which population it is**, drawn whether or not the other one is present —
    // with the list interleaved there is no group for a reader to infer it from. It is said under
    // each row's more options.
    await openMore(m, 'sess_worker-9:req_p')
    await openMore(m, 'sess_worker-7:req_1')
    expect(m.q('persons-queue-kind-sess_worker-9:req_p').innerText).toContain(
      'nobody else was ever asked',
    )
    expect(m.q('persons-queue-kind-sess_worker-7:req_1').innerText).toContain(
      'nobody above has answered',
    )
    for (const key of ['sess_worker-9:req_p', 'sess_worker-7:req_1']) {
      const label = m.q(`persons-queue-kind-${key}`).innerText
      expect(label).not.toContain('routed')
      expect(label).not.toContain('these')
      expect(label).not.toContain('them')
    }
    // ⛔ **The one list is NAMED with what its order means**, so a screen reader hears the ordering
    // rather than *"list, 2 items"*.
    expect(m.q('persons-queue-rows').getAttribute('aria-label')).toContain('longest-blocked first')

    // ⚑ **And with only one population the row label is still there** — `305 §1` was about a label
    // over a GROUP, and this one is a fact about a row.
    supply([], { decisions: [PERMISSION] })
    await nextTick()
    await openMore(m, 'sess_worker-9:req_p')
    expect(m.q('persons-queue-kind-sess_worker-9:req_p').innerText).toContain(
      'nobody else was ever asked',
    )
  })

  it('⛔ an escalated row draws no refusal sentence, and a decision draws no gap paragraph', async () => {
    supply(ONE, { decisions: [PERMISSION] })
    const m = await overlay(1180)
    expect(m.all('persons-queue-says-sess_worker-7:req_1')).toEqual([])
    expect(m.all('persons-queue-says-sess_worker-9:req_p')).toHaveLength(1)
    expect(m.all('persons-queue-unfollowable-sess_worker-9:req_p')).toEqual([])
  })

  /**
   * ⛔ **The two clocks, told apart in the copy** — see `PersonsQueueRow.since`. *Yours since* is
   * a claim that a person was TOLD at that moment; nothing ever told them about a routing.
   */
  it('⛔ a decision has been WAITING since, and an escalated question has been YOURS since', async () => {
    supply(ONE, { decisions: [PERMISSION] })
    const m = await overlay(1180)
    expect(m.q('persons-queue-since-sess_worker-9:req_p').innerText.trim()).toMatch(
      /^waiting since /,
    )
    expect(m.q('persons-queue-since-sess_worker-7:req_1').innerText.trim()).toMatch(/^yours since /)
  })

  it('🔴 the heading and the announcement name both populations, with one count over them', async () => {
    supply(ONE, { decisions: [PERMISSION] })
    const m = await overlay(1180)
    expect(m.q('persons-queue-heading').innerText.trim()).toBe(
      '1 question and 1 decision are waiting on you',
    )
    expect(m.q('persons-queue-count').innerText.trim()).toBe('2')
    expect(m.q('overlay-queue-announcement').textContent?.trim()).toBe(
      '1 question and 1 decision waiting on you.',
    )
  })

  /**
   * ⛔ **ONE scroller for both groups, and the band still bounds the whole card.** Two scrollers
   * in a bounded column can hide a whole group behind the other's overflow — and the group most
   * likely to be hidden is the one added last. ⚠️ The stop is what the bound exists for: a list
   * that grew without limit would push it off the screen, which is the one thing this card may
   * never do.
   */
  it('🔴 both groups stay on screen and share one scroller', async () => {
    const many = Array.from({ length: 12 }, (_unused, index) =>
      asked({ requestId: `req_e${String(index)}`, askedBy: `sess_e${String(index)}` }),
    )
    const decisions = Array.from({ length: 12 }, (_unused, index) =>
      onlyAPersons({ requestId: `req_d${String(index)}`, askedBy: `sess_d${String(index)}` }),
    )
    supply(many, { decisions })
    const m = await overlay(1180, 808)
    const card = m.q('persons-queue')
    const scrollers = [...card.querySelectorAll('*'), card].filter(
      (el) => getComputedStyle(el).overflowY === 'auto',
    )
    expect(scrollers).toHaveLength(1)
    expect((scrollers[0] as HTMLElement).className).toContain('pq-body')

    expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(808)
    expect(card.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    // ⚑ **And both groups are really in there**, so the bound is holding 24 rows rather than
    // hiding half of them behind a `v-if` this test never noticed.
    expect(card.querySelectorAll('.pq-row')).toHaveLength(24)
  })

  it('⛔ Home counts both populations in one group, and the label no longer says "escalated"', async () => {
    supply(ONE, { decisions: [PERMISSION] })
    await page.viewport(1440, 900)
    const home = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    expect(home.q('waiting-pill-count-questions').innerText.trim()).toBe('1')
    expect(home.q('waiting-pill-count-approvals').innerText.trim()).toBe('1')
    home.q('waiting-pill-approvals').click()
    await nextTick()
    expect(home.all('persons-queue-row-sess_worker-9:req_p')).toHaveLength(1)
    // ⛔ **And Home draws no heading or line** — those belong to the corner copy, where nothing
    // else on screen explains what the box is.
    expect(home.all('persons-queue-heading')).toEqual([])
    expect(home.all('persons-queue-line')).toEqual([])
  })

  /**
   * ⛔ **It travels, and it still never answers.** The button says the gesture it is about to
   * perform and then hands the row back to the screen — which opens the conversation, navigates and
   * scrolls to the card. Nothing here decides anything.
   */
  it('🔴 the button on a decision row leaves the modal and asks to travel', async () => {
    let closed = 0
    supply([], { decisions: [PERMISSION] })
    const m = await overlay(1180, 808, () => (closed += 1))
    const go = m.q('persons-queue-go-sess_worker-9:req_p')
    // ⚑ **D-017b** — the one press, *Open the conversation*.
    expect(go.innerText).toContain('Open the conversation')
    go.click()
    await nextTick()
    expect(closed).toBe(1)
    expect(travelled.map((row) => row.requestId)).toEqual(['req_p'])
    expect(travelled[0]?.kind).toBe('a-decision')
  })
})

/* --------------------------------------------------- §10 · 434 · clearing it where the summons is */

/**
 * 🔴 **434 · criterion 17's second clause, measured in the 200px band it has to live in.**
 *
 * ⛔ **The corner is the hard case and it is the one that matters.** `390`'s whole reason for
 * putting this summons on the overlay layer is that a sheet covers the rail — so if the answers fit
 * on Home and not here, then the one state the surface exists for is the state a person still
 * cannot clear anything in. ⚑ Every measurement below is at `--app-min-w` (1180), in the corner
 * copy, with a real sheet underneath.
 */
describe('§10 · the answers are reachable in the corner, and they change nothing else', () => {
  const KEY = 'sess_worker-7:req_1'

  it('🔴 the card’s own answers are drawn, each with what it does, and each takes a click', async () => {
    // ⚑ **UI-009 · a DECISION row** — what an answer does, and the gap after it, are drawn on a
    // decision's row only: on a question the label is the answer.
    const decisionKey = 'sess_worker-9:req_p'
    supply([], {
      decisions: [onlyAPersons({ requestId: 'req_p', askedBy: 'sess_worker-9' })],
      held: new Set(['sess_worker-9']),
      answerable: answerable(decisionKey),
    })
    const m = await overlay(1180)
    const buttons = permissionButtons(m.q('persons-queue'))
    expect(buttons.map((one) => one.querySelector('strong')?.textContent?.trim())).toEqual([
      'Approve',
      'Deny',
    ])
    // ⛔ **`390`'s own question, asked of the new controls**: is the thing I am pointing at the
    // thing that gets the click. A button that renders and is covered is `390` with the subject
    // changed again.
    for (const button of buttons) expect(reachable(button)).toBe(true)
    expect(buttons[0]!.querySelector('small')?.textContent).toContain('the agent may do this once')
    expect(buttons[1]!.querySelector('small')?.textContent).toContain('refused this one thing')
  })

  it('🔴 pressing one settles THAT row with THAT decision — and does not travel or close', async () => {
    supply(ONE, { held: new Set(['sess_worker-7']), answerable: answerable(KEY) })
    const m = await overlay(1180)
    const buttons = permissionButtons(m.q('persons-queue'))
    buttons[1]!.click()
    await nextTick()
    expect(settled).toHaveLength(1)
    expect(settled[0]!.row.key).toBe(KEY)
    expect(settled[0]!.decision.label).toBe('Deny')
    // ⛔ **It is not the travelling gesture**, which is the one thing a queue that only navigated
    // could ever do.
    expect(travelled).toEqual([])
    // ⛔ **And the layer stays open**, because a person clearing three things must not have it
    // close under them after the first.
    expect(m.all('overlay-host').length).toBe(1)
    expect(m.all('persons-queue').length).toBe(1)
    // 🔴 **The row is STILL THERE** — nothing in this window removes it. The ledger does, at the
    // next look, which is the lag `§9.5` states rather than hides.
    expect(m.all(`persons-queue-row-${KEY}`)).toHaveLength(1)
  })

  it('🔴 the take-over door is pressed here and does not navigate', async () => {
    const m = await overlay(1180)
    m.q(`persons-queue-take-over-${KEY}`).click()
    await nextTick()
    expect(takenOver.map((row) => row.key)).toEqual([KEY])
    expect(travelled).toEqual([])
  })

  /**
   * ⛔ **The band is the constraint `401` reserved and `434` may not spend.** Two answers, their
   * consequence lines, the work line and two controls all arrive inside one 200px column — so the
   * assertion is the band's own arithmetic, unchanged, with the tallest row this surface can draw
   * inside it.
   */
  it('⛔ answers stay within the queue band', async () => {
    const m = await overlay(1180)
    const alone = m.q('persons-queue').getBoundingClientRect()
    supply(
      Array.from({ length: 6 }, (_unused, index) =>
        asked({ requestId: `req_${String(index)}`, askedBy: `sess_worker-${String(index)}` }),
      ),
      {
        held: new Set(Array.from({ length: 6 }, (_u, index) => `sess_worker-${String(index)}`)),
        answerable: new Map(
          Array.from({ length: 6 }, (_u, index) => {
            const key = `sess_worker-${String(index)}:req_${String(index)}`
            return [key, live(key)] as const
          }),
        ),
      },
    )
    await nextTick()
    const band = m.q('overlay-host').querySelector<HTMLElement>('.overlay-corner')!
    const box = band.getBoundingClientRect()
    expect(Math.round(box.left)).toBe(10)
    expect(Math.round(box.width)).toBe(200)
    const crowded = m.q('persons-queue').getBoundingClientRect()
    expect(Math.round(crowded.bottom)).toBe(Math.round(alone.bottom))
    expect(reachable(m.q('persons-queue'))).toBe(true)
    expect(m.q('persons-queue').getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    // ⛔ **The answers stayed INSIDE the 200px column**, rather than overflowing it sideways into
    // the sheet — which a row of side-by-side buttons would have done at this width.
    const drawn = permissionButtons(m.q('persons-queue'))
    // ⚑ **Non-vacuity: there really are answers to measure** — the loop below passes over nothing.
    expect(drawn).toHaveLength(12)
    for (const button of drawn) {
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(Math.round(box.right) + 1)
    }
  })

  it('🔴 a read that has stopped answering says so, on the card', async () => {
    supply(ONE, { lastLookAnswered: { questions: false, decisions: true } })
    const m = await overlay(1180)
    expect(m.q('persons-queue-stale').innerText).toContain('may be missing')
    // ⚑ **And the rows it had are still drawn** — the disclosure is beside them, never instead.
    expect(m.all(`persons-queue-row-${KEY}`)).toHaveLength(1)
    supply(ONE)
    await nextTick()
    expect(m.all('persons-queue-stale')).toEqual([])
  })

  /**
   * 🔴 **453 · the card draws at all when there was no ledger behind the answer.**
   *
   * ⛔ **This is the `v-if` and not only the sentence.** The section was gated on
   * `rows.length > 0 || partial || stale`, and a `no-ledger` answer is none of those — so at zero
   * rows the card rendered NOTHING and Home fell back to *"Nothing needs you. The workspace is
   * quiet."* over a reader that had no database to look in. ⚑ Asserted in the browser because SSR
   * would pass on a `v-if` that never ran.
   */
  it('🔴 no ledger behind the answer draws the card, with the honest heading', async () => {
    supply([], { noLedger: true })
    const m = await overlay(1180)
    expect(m.all('persons-queue')).toHaveLength(1)
    expect(m.q('persons-queue-no-ledger').innerText).toContain('Can’t read what’s waiting')
    expect(m.q('persons-queue-heading').innerText.trim()).toBe('No list could be read at all')
    // ⛔ **And no count**, for the same reason `403`'s disclosure-only card draws none: a `0` badge
    // spends a reader's attention to tell them there was nothing to spend it on.
    expect(m.all('persons-queue-count')).toEqual([])
    // ⚑ **The paired positive**: the same empty rows with a ledger behind them draw no card at
    // all, which is what makes this a measurement rather than a card that is always there.
    supply([])
    await nextTick()
    expect(m.all('persons-queue')).toEqual([])
  })

  /**
   * 🔴 **453 · a ledger row this app could not read is disclosed on the card** — `150`'s skip,
   * which has been silent above the store since it was written.
   */
  it('🔴 a dropped ledger row says so, beside the rows that did land', async () => {
    supply(ONE, { rowsUnread: 2 })
    const m = await overlay(1180)
    expect(m.q('persons-queue-rows-dropped').innerText).toContain('may be missing')
    // ⛔ **Beside the rows and never instead of them** — one unreadable row does not delete the
    // list, which is the whole reason it is counted rather than thrown.
    expect(m.all(`persons-queue-row-${KEY}`)).toHaveLength(1)
    supply(ONE)
    await nextTick()
    expect(m.all('persons-queue-rows-dropped')).toEqual([])
  })

  it('⚑ criterion 20’s *which work* is on the row, with its gap', async () => {
    // ⚑ **UI-009 · a DECISION row** — the work line is a decision's only; a question's row
    // explained the machinery with it.
    const decisionKey = 'sess_worker-9:req_p'
    const decision = onlyAPersons({ requestId: 'req_p', askedBy: 'sess_worker-9' })
    supply([], { decisions: [{ ...decision, work: [{ label: 'W1.12' }] }] })
    const m = await overlay(1180)
    await openMore(m, decisionKey)
    const work = m.q(`persons-queue-work-${decisionKey}`).innerText
    expect(work).toContain('W1.12')
    expect(work).toContain('No related task is recorded')

    supply([], { decisions: [decision] })
    await nextTick()
    expect(m.q(`persons-queue-work-${decisionKey}`).innerText).toContain(
      'No piece of work is recorded',
    )
  })
})

/**
 * 🔴 **§12 · 468 · what a person READS in the five seconds after the press.**
 *
 * ⛔ **The gap has never been read as a sight.** `persons-queue.test.ts` §9.5 pins that the row
 * survives a settle and `§10` above pins that it survives a real click — both assert PRESENCE.
 * ⚠️ Neither reads the words, and the words were the defect: once the card in this window closed,
 * the row fell into the branch for *"this window holds that conversation and its card is not in the
 * part on screen — open it to answer"*, about a card the person had just answered from that row.
 *
 * ⚑ **Every case here is a PAIR**, because the two states differ by one fact and a test that read
 * either alone would pass against a surface that drew one sentence for both.
 */
describe('§12 · 468 · the sentence in the gap, and the refusal that used to be silent', () => {
  const KEY = 'sess_worker-7:req_1'
  const HELD = new Set(['sess_worker-7'])

  it('🔴 the press is answered on the row, in words, in the tick it is made', async () => {
    supply(ONE, { held: HELD, answerable: answerable(KEY, { sent: true }) })
    const m = await overlay(1180)
    // ⛔ **`207` M2's rule, read as a person reads it** — the buttons are gone and the reason is
    // where they were. This is the first assertion in this repository that reads it as text.
    expect(permissionButtons(m.q(`persons-queue-row-${KEY}`))).toHaveLength(0)
    const said = m.q(`persons-queue-no-answer-${KEY}`)
    expect(visible(said)).toBe(true)
    expect(said.innerText.trim()).toBe('Answer already on its way.')
  })

  it('⛔ …and the control: an unpressed row draws buttons and no sentence at all', async () => {
    supply(ONE, { held: HELD, answerable: answerable(KEY) })
    const m = await overlay(1180)
    expect(permissionButtons(m.q(`persons-queue-row-${KEY}`))).toHaveLength(2)
    expect(m.all(`persons-queue-no-answer-${KEY}`)).toHaveLength(0)
  })

  it('🔴 once the card here has CLOSED, the row says so instead of sending them back to it', async () => {
    // ⚠️ **The live projection is empty and the conversation is still held** — which is exactly
    // the state a `user_decision` leaves behind, one round trip after the press and up to five
    // seconds before the next look.
    supply(ONE, { held: HELD, answerable: new Map(), answeredFromHere: new Set([KEY]) })
    const m = await overlay(1180)
    const said = m.q(`persons-queue-no-answer-${KEY}`)
    expect(said.innerText.trim()).toBe('Already answered here.')
    // 🔴 **The false instruction is GONE.** Before 468 this row told the person to open the conversation.
    expect(said.innerText).not.toContain('Open the conversation to answer')
    // ⛔ …and the row is still in the list, because the ledger has not been asked again. 468 moved
    // the words and not the authority.
    expect(m.all(`persons-queue-row-${KEY}`)).toHaveLength(1)
  })

  it('⛔ …and the control: a held card this window never answered keeps the paging sentence', async () => {
    supply(ONE, { held: HELD, answerable: new Map(), answeredFromHere: new Set<string>() })
    const m = await overlay(1180)
    expect(m.q(`persons-queue-no-answer-${KEY}`).innerText).toContain(
      'Open the conversation to answer',
    )
  })

  it('🔴 a refused answer brings the buttons back WITH the host’s own sentence', async () => {
    supply(ONE, {
      held: HELD,
      answerable: answerable(KEY, { sent: false, refused: 'that answer was not usable' }),
    })
    const m = await overlay(1180)
    // ⛔ **Answerable again** — `noteAnswer` puts the request back on the table, so a person can
    // press again; what they could not do before 468 is learn why they had to.
    expect(permissionButtons(m.q(`persons-queue-row-${KEY}`))).toHaveLength(2)
    const why = m.q('permission-refused')
    expect(visible(why)).toBe(true)
    expect(why.innerText.trim()).toBe('that answer was not usable')
  })

  it('⛔ …and the control: nothing bounced, nothing is drawn', async () => {
    supply(ONE, { held: HELD, answerable: answerable(KEY) })
    const m = await overlay(1180)
    expect(m.all('permission-refused')).toHaveLength(0)
  })

  /**
   * 🔴 **487 · the third surface says why it cannot be allowed** (`483`'s repair 1, §1.2).
   *
   * ⛔ **This is the surface a spawned child's card is reached from** (`403`), and HO-030 §2 rules
   * that a sentence true on one surface and absent on another *"trains the reader out of
   * looking"*. ⚠️ The row can still be REFUSED — that is 487's whole point — so the sentence is
   * not a {@link NoAnswerHere}, and the buttons stay beside it.
   */
  it('🔴 a withheld-positive row says so, and keeps both refusals (487)', async () => {
    supply(ONE, {
      held: HELD,
      answerable: answerable(KEY, { withhold: true }),
    })
    const m = await overlay(1180)
    const said = m.q('permission-cannot-allow')
    expect(visible(said)).toBe(true)
    expect(said.innerText.trim()).toBe(noPositiveSays('could-not-describe-the-grant'))
    // ⛔ **Beside the answers, not instead of them** — a sentence that replaced the buttons would
    // be `nothing-on-offer` again, about a row that has two.
    expect(permissionButtons(m.q(`persons-queue-row-${KEY}`))).toHaveLength(2)
    expect(m.all(`persons-queue-no-answer-${KEY}`)).toHaveLength(0)
  })

  it('⛔ …and the control: a row that can be allowed says nothing about it (487)', async () => {
    supply(ONE, { held: HELD, answerable: answerable(KEY) })
    const m = await overlay(1180)
    expect(m.all('permission-cannot-allow')).toHaveLength(0)
    expect(permissionButtons(m.q(`persons-queue-row-${KEY}`))).toHaveLength(2)
  })

  /**
   * ⚑ **The weight, and it is the card's.** `PermissionCard`'s own `.refused` paragraph is
   * `var(--muted)`; a queue that drew the same sentence louder would make the quieter surface look
   * like the less important one. ⛔ Read as a COLOUR rather than as a class name, because a class
   * proves only that somebody wrote one.
   */
  it('⚑ the refusal is quiet-secondary, not a second summons', async () => {
    // ⚠️ **A DECISION row, because an escalated one has no `says`** — `PersonsQuestion` carries
    // `says: null` and the amber paragraph is not drawn for it at all. ⛔ The first draft of this
    // case guarded the amber half on `if (says !== undefined)` over an escalated row, so the half
    // that matters never ran: a control that cannot be reached measures nothing.
    const decisionKey = 'sess_worker-9:req_p'
    supply([], {
      decisions: [onlyAPersons({ requestId: 'req_p', askedBy: 'sess_worker-9' })],
      held: new Set(['sess_worker-9']),
      answerable: answerable(decisionKey, { sent: false, refused: 'that answer was not usable' }),
    })
    const m = await overlay(1180)
    const why = m.q('permission-refused')
    const work = m.q(`persons-queue-work-${decisionKey}`)
    // The two are the same weight, and `pq-work` is the file's own quiet-secondary precedent.
    expect(getComputedStyle(why).color).toBe(getComputedStyle(work).color)
    // ⛔ …and NOT the amber a summons is spent under — `pq-says` holds that licence, and this row
    // really does draw one, which is what makes the inequality a measurement.
    const says = m.q(`persons-queue-says-${decisionKey}`)
    await openMore(m, decisionKey)
    expect(says.innerText.trim().length).toBeGreaterThan(0)
    expect(getComputedStyle(why).color).not.toBe(getComputedStyle(says).color)
  })
})

/**
 * The live smoke reads a decision row's answers by `button[data-permission-decision]`. The queue's
 * door to the conversation is one of the card's buttons, so a read of every button counts it as an
 * answer. The smoke's own source pins that it uses this selector.
 */
describe('§13 · a decision row’s answers are the buttons that carry a decision', () => {
  const KEY = 'sess_worker-9:req_p'
  const ANSWERS = 'button[data-permission-decision]'
  const decisions = [onlyAPersons({ requestId: 'req_p', askedBy: 'sess_worker-9' })]
  const held = new Set(['sess_worker-9'])
  const words = (row: Element): (string | undefined)[] =>
    [...row.querySelectorAll(ANSWERS)].map((one) =>
      one.querySelector('strong')?.textContent?.trim(),
    )

  it('🔴 an offered row: its answers are the two decisions, and its door is none of them', async () => {
    supply([], { decisions, held, answerable: answerable(KEY) })
    const m = await overlay(1180)
    const row = m.q(`persons-queue-row-${KEY}`)
    expect(words(row)).toEqual(['Approve', 'Deny'])
    // The door sits among the card's buttons, so reading them all would count a third answer.
    expect(row.querySelectorAll('.permission-actions button')).toHaveLength(3)
  })

  it('⛔ …and with its answer already sent: no answers, whatever else the row draws', async () => {
    supply([], { decisions, held, answerable: answerable(KEY, { sent: true }) })
    const m = await overlay(1180)
    expect(words(m.q(`persons-queue-row-${KEY}`))).toEqual([])
  })
})
