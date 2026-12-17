import type { PersonsQuestion } from '../../src/shared/question-contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import WaitingOnYou from '../../src/renderer/src/components/WaitingOnYou.vue'
import PersonsQueue from '../../src/renderer/src/components/PersonsQueue.vue'
import { mount, unmountAll, visible } from './harness'
import {
  setUp,
  cleanUp,
  NOW,
  travelled,
  NAMED,
  routed,
  asked,
  ONE,
  answerable,
  supply,
  overlay,
  reachable,
  tab,
  openMore,
} from './persons-queue.fixture'

/**
 * 🔴 **401 · the queue that ends at a person, measured where a person would see it.**
 *
 * ## ⛔ Why this is a DOM file and not a render one
 *
 * The load-bearing claims are all about two layers of a real layout: that the summons and the
 * emergency stop occupy disjoint bands, that neither is under the other, and that the stop is
 * still one Shift+Tab away when the summons is drawn. ⚑ `390`'s own probe samples one point, and
 * `392` measured what that misses — so §1 reads rects and §2 reads paint order, and each has a
 * planted control that fails when the property it measures stops holding.
 *
 * ⚠️ **The viewport is shared across this whole directory**, so it is captured before the first
 * resize and restored after every test.
 */

beforeEach(setUp)
afterEach(cleanUp)

it('switches the Waiting on you questions between oldest and newest first', async () => {
  const older = asked({ requestId: 'older', askedBy: 'sess_older', escalatedAt: NOW - 2 })
  const newer = asked({ requestId: 'newer', askedBy: 'sess_newer', escalatedAt: NOW })
  const middle = asked({ requestId: 'middle', askedBy: 'sess_middle', escalatedAt: NOW - 1 })
  const sameDate = asked({ ...middle.request, escalatedAt: NOW })
  const latest = asked({ requestId: 'latest', askedBy: 'sess_latest', escalatedAt: NOW + 1 })
  const earlier = asked({ requestId: 'earlier', askedBy: 'sess_earlier', escalatedAt: NOW - 3 })
  supply([newer, middle, older])
  const home = mount(WaitingOnYou, {}, { width: 1180, height: 808 })
  await nextTick()
  const order = () =>
    Array.from(home.q('waiting-list-questions').children, (card) =>
      card.querySelector('[data-cy^="persons-queue-row-"]')?.getAttribute('data-cy'),
    )
  const keys = (...requests: PersonsQuestion[]) =>
    requests.map(({ request }) => `persons-queue-row-${request.askedBy}:${request.requestId}`)
  const select = home.q('waiting-sort') as HTMLSelectElement
  const pickOrder = async (value: string) => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
  }

  expect(select.selectedOptions[0]?.textContent).toBe('Oldest first')
  expect(order()).toEqual(keys(older, middle, newer))
  await pickOrder('newest')
  expect(select.selectedOptions[0]?.textContent).toBe('Newest first')
  expect(order()).toEqual(keys(newer, middle, older))

  // The refresh makes two dates equal. The queue's key order would now put middle first.
  supply([older, sameDate, newer, latest])
  await nextTick()
  expect(order()).toEqual(keys(newer, sameDate, older))
  home.q('waiting-show-new').click()
  await nextTick()
  expect(order()).toEqual(keys(latest, newer, sameDate, older))

  supply([older, sameDate, newer, latest, earlier])
  await nextTick()
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
  try {
    home.q('waiting-show-new').click()
    await nextTick()
    expect(order()).toEqual(keys(latest, newer, sameDate, older, earlier))
    expect(scroll.mock.contexts).toEqual([home.q('waiting-list-questions').lastElementChild])
  } finally {
    scroll.mockRestore()
  }

  await pickOrder('oldest')
  expect(order()).toEqual(keys(earlier, older, sameDate, newer, latest))
})

describe('The waiting queue stays reachable in an overlay', () => {
  it.each([1440, 1200, 1180])('keeps the queue in its band at %spx', async (width) => {
    const m = await overlay(width)
    const band = m.q('overlay-host').querySelector<HTMLElement>('.overlay-corner')!
    const box = band.getBoundingClientRect()
    const queue = m.q('persons-queue')
    const card = queue.getBoundingClientRect()
    expect(Math.round(box.left)).toBe(10)
    expect(Math.round(box.width)).toBe(200)
    expect(Math.round(card.left)).toBe(10)
    expect(Math.round(card.right)).toBe(210)
    expect(Math.round(card.bottom)).toBe(Math.round(box.bottom))
    expect(reachable(queue)).toBe(true)
  })

  it('a layer above the queue makes it unreachable', async () => {
    const m = await overlay(1180)
    const lid = document.createElement('div')
    lid.style.cssText = 'position:fixed;inset:0;z-index:3;background:#fff'
    m.q('overlay-host').append(lid)
    await nextTick()
    expect(reachable(m.q('persons-queue'))).toBe(false)
    lid.remove()
  })

  it('reaches the queue with Shift+Tab from the opening focus', async () => {
    const m = await overlay(1180)
    tab(true)
    await nextTick()
    expect(m.q('persons-queue').contains(document.activeElement)).toBe(true)
  })

  it('⛔ the summons does not take the focus a dialog opens with', async () => {
    const m = await overlay(1180)
    const active = document.activeElement as HTMLElement | null
    expect(active).not.toBe(null)
    expect(m.q('persons-queue').contains(active)).toBe(false)
    expect(m.q('capabilities-sheet').contains(active)).toBe(true)
  })

  /**
   * ⚑ **The summons is IN the tab order, immediately before the stop** — which is what makes it
   * reachable by keyboard at all, and what keeps the stop last.
   *
   * ⛔ **Asserted as the order rather than as two keystrokes.** `OverlayHost`'s trap only
   * intercepts Tab at the ENDS of its own list; in between, the browser's own focus move does the
   * work, and a synthesised `keydown` performs no default action — so a second `tab(true)` here
   * moves nothing and a test written that way would be measuring the harness. The host's own
   * selector is the tab order, so this reads it.
   */
  it('🔴 the last focus in the overlay is reachable through the queue', async () => {
    const m = await overlay(1180)
    const host = m.q('overlay-host')
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    const order = [...host.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    )
    expect(order.at(-1)).toBe(m.q('persons-queue-go-sess_worker-7:req_1'))
    expect(host.contains(m.q('persons-queue'))).toBe(true)

    // ⛔ **The paired negative**: with nothing waiting, the stop is still last and the element
    // before it belongs to the panel — so the assertion above is about the summons being inserted
    // in the right place rather than about the stop being last, which was already true.
    supply([])
    await nextTick()
    const without = [...host.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    )
    expect(m.q('capabilities-sheet').contains(without.at(-1)!)).toBe(true)
  })

  /**
   * ⚠️ **Pressing it does not dismiss what a person was doing by accident.** `OverlayHost` closes
   * on a mousedown that STARTED on the backdrop, and this is the assertion that the summons is a
   * child of the backdrop and not the backdrop itself.
   */
  it('⛔ a mousedown on the summons is not a click-out', async () => {
    let closed = 0
    const m = await overlay(1180, 808, () => (closed += 1))
    m.q('persons-queue').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await nextTick()
    expect(closed).toBe(0)
  })
})

/* ------------------------------------------------------------- §3 · the chain, drawn from the rows */

describe('§3 · worker → pm → you', () => {
  it('🔴 one name per participant, in order, with the person last', async () => {
    const m = await overlay(1180)
    // ⚑ **613 · read off the MARKED elements rather than the list items**, because a hop now
    // carries a name AND the act — see `PersonsQueueHop.did`. ⛔ The mark did not move: it is on
    // the name, which is still exactly what the host said, and the act is its sibling.
    const hops = [
      ...m.q('persons-queue-chain-sess_worker-7:req_1').querySelectorAll<HTMLElement>(NAMED),
    ].map((el) => el.innerText.trim())
    expect(hops).toEqual(['worker-7', 'pm-alpha', 'you'])
    expect(m.all('persons-queue-you')).toHaveLength(1)
    expect(m.q('persons-queue-you').innerText.trim()).toBe('you')
  })

  /**
   * 🔴 **The law: what is DRAWN reconstructs what the host SAID.** The names on screen, re-joined
   * the way HO-007 words the line, are the sentence the host composed from the same walk — so the
   * two renderings of one chain cannot come apart. ⚑ And the sentence itself is the list's
   * accessible name, so a reader gets the prose and a looker gets the shape.
   */
  it('🔴 the drawn hops re-join into the host’s own evidence line', async () => {
    const pm = routed({ requestId: 'req_2', askedBy: 'sess_pm-alpha', parent: 'sess_lead' })
    supply([
      asked({ requestId: 'req_1', askedBy: 'sess_worker-7' }, (id) =>
        id === 'sess_pm-alpha' ? pm : null,
      ),
    ])
    const m = await overlay(1180)
    const list = m.q('persons-queue-chain-sess_worker-7:req_1')
    // ⚑ **613 · the NAMES, which is what the sentence is a join of** — the act beside each one is
    // this app's own claim about the hop and was never part of HO-007's line.
    const hops = [...list.querySelectorAll<HTMLElement>(NAMED)].map((el) => el.innerText.trim())
    const clauses = hops.slice(0, -1).map((hop, index) => `${hop} waiting on ${hops[index + 1]!}`)
    expect(clauses.join(', ')).toBe(list.getAttribute('aria-label'))
    expect(list.getAttribute('aria-label')).toBe(
      'worker-7 waiting on pm-alpha, pm-alpha waiting on lead, lead waiting on you',
    )
  })

  /**
   * ⛔ **The arrow is a pseudo-element**, so the only text in a hop is the name the host gave it.
   * ⚠️ Asserted rather than assumed: a separator rendered as a text node would be read back by the
   * law above and would make it pass on a chain nobody could read.
   */
  it('⛔ a hop’s text is the name, the act, and nothing else', async () => {
    const m = await overlay(1180)
    for (const hop of [...m.q('persons-queue-chain-sess_worker-7:req_1').children]) {
      expect((hop as HTMLElement).innerText.trim()).not.toContain('→')
    }
    // ⚑ **613 · and the marked element is still the name ALONE** — the chain's rule did not
    // relax when the act arrived; the act is a sibling, not more text inside the mark. See
    // `the-chain-a-question-carries.dom.test.ts` §1 for the whole of it.
    for (const named of m.all('persons-queue-hop')) {
      expect(named.innerText.trim()).not.toContain(' ')
    }
  })
})

/* ---------------------------------------------------------------- §4 · the three absences, on screen */

describe('§4 · three ways to be handed nothing, three different screens', () => {
  it('🔴 nobody has answered yet: nothing is drawn, and nothing is claimed', async () => {
    // ⛔ **BOTH refused** (⚑ all three from `446` until D-016 took proposals out) — one refused and
    // the other empty is a different screen, and it is the next test. ⚠️ The rule was never about a
    // count: it is that `null` means *nothing has been drawn yet*, and one list that HAS answered is
    // enough to draw.
    supply(null, { decisions: null })
    const m = await overlay(1180)
    expect(m.all('persons-queue')).toEqual([])
    // ⚑ **The paired positive**, so the assertion is about the null and not about the mount.
    supply(ONE)
    await nextTick()
    expect(m.all('persons-queue')).toHaveLength(1)
  })

  /**
   * 🔴 **The fourth absence, and it was invisible in the first version** (403, from the review):
   * one read refused while the other came back EMPTY.
   *
   * ⛔ **`rows.length` is 0 there, so the card drew nothing and Home said the workspace was
   * quiet** — over a population the app had failed to read, which is `086`'s false all-clear made
   * out of a failure rather than out of a fact. ⚑ A card carrying only the short-list line is the
   * honest screen, and Home is forbidden to claim quiet beside it.
   */
  it('🔴 one read refused and the other empty draws the disclosure, not silence', async () => {
    supply(null, { decisions: [] })
    const m = await overlay(1180)
    expect(m.all('persons-queue')).toHaveLength(1)
    expect(m.all('persons-queue-row-sess_worker-7:req_1')).toEqual([])
    expect(m.q('persons-queue-partial').innerText).toContain('Couldn’t read one list')

    // 🔴 **The card says ONE thing, and the photograph is what found this.** It was drawing the
    // strong line *"Nothing is waiting on you"* and a `0` badge directly above the disclosure —
    // one card claiming to know and saying it does not, with a count of nothing between them.
    expect(m.q('persons-queue-heading').innerText.trim()).toBe('One list could not be read')
    expect(m.q('persons-queue-count').innerText.trim()).toBe('*')
    expect(m.all('persons-queue-line')).toEqual([])
    // ⚑ **The paired positive**: with a row to draw, the heading and the count come back —
    // ⚑ **UI-009** and the line does not: it explained the machinery, and it is gone.
    supply(ONE, { decisions: [] })
    await nextTick()
    expect(m.q('persons-queue-heading').innerText.trim()).toBe('A question is waiting on you')
    expect(m.q('persons-queue-count').innerText.trim()).toBe('1')
    expect(m.all('persons-queue-line')).toEqual([])
    supply(null, { decisions: [] })
    await nextTick()

    // ⛔ **And the announcement stays SILENT**, because there is nothing to summon anybody for —
    // the disclosure is a caveat on a list, not a summons.
    expect(m.q('overlay-queue-announcement').textContent?.trim()).toBe('')

    unmountAll()
    await page.viewport(1440, 900)
    const home = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    expect(home.all('waiting-list-none')).toEqual([])
    expect(home.all('waiting-intro')).toEqual([])
    expect(home.q('waiting-list-short').innerText).toContain("Couldn't read all of this list")
    // The list could not be read whole and holds nothing known: its pill claims no number.
    expect(home.q('waiting-pill-count-questions').innerText.trim()).toBe('')

    // ⚑ **The paired positive**: with both reads landed and empty, the claim comes back.
    supply([], { decisions: [] })
    await nextTick()
    expect(home.q('waiting-list-none').innerText).toBe('No questions for you.')
    expect(home.q('waiting-intro').innerText).toBe('Nothing needs you.')
    expect(home.all('waiting-list-short')).toEqual([])
  })

  it('⛔ nothing is waiting: still nothing drawn — and Home is the surface that says so', async () => {
    supply([])
    const m = await overlay(1180)
    expect(m.all('persons-queue')).toEqual([])

    unmountAll()
    const home = mount(WaitingOnYou, {}, { width: 1180, height: 808 })
    await nextTick()
    expect(home.q('waiting-pill-count-questions').innerText.trim()).toBe('0')
    expect(home.q('waiting-intro').innerText).toBe('Nothing needs you.')
    expect(home.q('waiting-list-none').innerText).toBe('No questions for you.')
  })

  /**
   * ⛔ **The walk did not arrive**: the row says so, and no hop on it says `you`. ⚠️ The paired
   * negative is the ordinary row above, which does say it — so the assertion measures the state
   * rather than the absence of the word from the whole file.
   */
  it('⛔ a chain that could not be followed names nobody as the answerer', async () => {
    const a = routed({ requestId: 'req_a', askedBy: 'sess_a', parent: 'sess_b' })
    const b = routed({ requestId: 'req_b', askedBy: 'sess_b', parent: 'sess_a' })
    supply([
      asked({ requestId: 'req_a', askedBy: 'sess_a', parent: 'sess_b' }, (id) =>
        id === 'sess_b' ? b : id === 'sess_a' ? a : null,
      ),
    ])
    const m = await overlay(1180)
    expect(visible(m.q('persons-queue-unfollowable-sess_a:req_a'))).toBe(true)
    expect(m.q('persons-queue-unfollowable-sess_a:req_a').innerText).toContain(
      'Couldn’t find who should answer',
    )
    expect(m.all('persons-queue-you')).toEqual([])

    supply(ONE)
    await nextTick()
    expect(m.all('persons-queue-unfollowable-sess_worker-7:req_1')).toEqual([])
    expect(m.all('persons-queue-you')).toHaveLength(1)
  })

  it('⛔ a missing stamp reads as "no time recorded", never as a moment', async () => {
    supply([asked({ requestId: 'req_1', askedBy: 'sess_worker-7', escalatedAt: null })])
    const m = await overlay(1180)
    // ⛔ **And it says where it SORTED** (434). The list is oldest-first, so a row at the bottom
    // with no words on it reads as the newest thing in it — which is the one claim an unrecorded
    // instant cannot make.
    expect(m.q('persons-queue-since-sess_worker-7:req_1').innerText.trim()).toBe(
      'no time recorded — listed last, not first',
    )

    supply(ONE)
    await nextTick()
    expect(m.q('persons-queue-since-sess_worker-7:req_1').innerText.trim()).toBe(
      'yours since 2m ago',
    )
  })
})

/* ------------------------------------------------------------------- §5 · the route, and what it is not */

describe('§5 · it takes you to the card, and it never answers', () => {
  it('🔴 pressing it travels, and names the row it travelled for', async () => {
    const m = await overlay(1180)
    m.q('persons-queue-go-sess_worker-7:req_1').click()
    await nextTick()
    expect(travelled.map((row) => row.key)).toEqual(['sess_worker-7:req_1'])
  })

  /**
   * ⛔ **From inside a modal it LEAVES first.** The host is the only party that knows how to close
   * itself, and a surface swap behind an open dialog is a result a person cannot see.
   */
  it('🔴 inside an overlay it asks the host to close, and the host closes', async () => {
    let closed = 0
    const m = await overlay(1180, 808, () => (closed += 1))
    m.q('persons-queue-go-sess_worker-7:req_1').click()
    await nextTick()
    expect(closed).toBe(1)
    expect(travelled).toHaveLength(1)
  })

  /** ⚠️ …and the in-flow copy travels without asking anybody to close anything. */
  it('⛔ on Home it travels and asks nothing to close', async () => {
    const m = mount(PersonsQueue, {}, { width: 640, height: 400 })
    await nextTick()
    m.q('persons-queue-go-sess_worker-7:req_1').click()
    await nextTick()
    expect(travelled).toHaveLength(1)
  })

  /**
   * ⛔ **The whole surface offers exactly one control per row, and it is the route.** Knowledge
   * escalates; authority does not — so there is no Allow, no Deny, no Answer and no text box
   * anywhere on it. ⚑ A census over the real DOM rather than over the template's source, so a
   * control added by a child component is caught too.
   */
  /**
   * 🔴 **`401`'s negative, and `434` is the dispatch that LIFTED it** (HO-024 criterion 17:
   * *"clearing it there clears it everywhere"*).
   *
   * ⛔ **What it asserted — *there is nothing here that could answer anything* — is no longer the
   * rule, and pretending otherwise would have been the safer-looking way to leave a criterion
   * unmet.** ⚑ What survives of it is the half that is still true and is now the DISCRIMINANT: a
   * row this window cannot answer offers nothing to press but the way there. The queue never
   * gained an answer path of its own; it gained the card's.
   */
  it('⛔ a row this window cannot answer still offers nothing but the way there', async () => {
    const m = await overlay(1180)
    const root = m.q('persons-queue')
    const controls = [
      ...root.querySelectorAll('button, input, select, textarea, [contenteditable]'),
    ]
    // ⚑ Two: the way there, and `336`'s door — and the second one CLAIMS rather than answers.
    expect(controls.map((one) => one.getAttribute('data-cy'))).toEqual([
      'persons-queue-toggle',
      'persons-queue-take-over-sess_worker-7:req_1',
      'persons-queue-go-sess_worker-7:req_1',
    ])
    for (const word of ['Allow', 'Deny', 'Approve', 'Reject']) {
      expect(root.innerText, `the queue offered ${word}`).not.toContain(word)
    }
    // ⛔ **And it says why**, rather than leaving a person to work out that the buttons are missing.
    expect(m.q('persons-queue-no-answer-sess_worker-7:req_1').innerText).toContain(
      'Nobody holds that conversation yet',
    )
  })

  // ⚑ **D-017b · one press everywhere** — the conversation opens in its full view whoever holds it,
  // so the row names ONE gesture, held or not. ⛔ It forked *Open* / *Take it over and open it*.
  it('🔴 the gesture is named before it is made: one press, held here or not', async () => {
    const m = await overlay(1180)
    const go = (): string => m.q('persons-queue-go-sess_worker-7:req_1').innerText.trim()
    expect(go()).toContain('Open the conversation')
    expect(go()).not.toContain('Take it over')
    supply(ONE, { held: new Set(['sess_worker-7']) })
    await nextTick()
    expect(go()).toContain('Open the conversation')
    expect(go()).not.toContain('Take it over')
  })

  it('⛔ a card open in this window says so, and the row is still listed', async () => {
    // ⚑ **D-017 · R19 — *Waiting on you* no longer lists that card beside this row**
    // (`listedNowhereElse`), so the row says where the card IS rather than that it is listed twice.
    supply(ONE, { answerable: answerable('sess_worker-7:req_1') })
    const m = await overlay(1180)
    expect(m.all('persons-queue-row-sess_worker-7:req_1')).toHaveLength(1)
    await openMore(m, 'sess_worker-7:req_1')
    expect(m.q('persons-queue-also-sess_worker-7:req_1').innerText).toContain(
      'Its card is open in this window too',
    )

    supply(ONE)
    await nextTick()
    expect(m.all('persons-queue-also-sess_worker-7:req_1')).toEqual([])
  })
})

/* ------------------------------------------------------------------------ §6 · Home, and its arithmetic */

describe('§6 · Home cannot say the workspace is quiet over one of these', () => {
  it('🔴 the group, its label and its count are drawn from the same list', async () => {
    await page.viewport(1440, 900)
    const m = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    // ⚠️ **Lower-cased, because `.group-label` is `text-transform: uppercase`** and `innerText`
    // reports the TRANSFORMED text — a comparison against the authored casing would be red for a
    // reason that has nothing to do with the words.
    // ⛔ **`403` renamed it, and the rename is the point rather than churn.** The group now holds
    // requests that were NEVER escalated — a permission a spawned child parked on was a person's
    // from the instant it was routed — so the old label described half of its own contents.
    expect(m.q('waiting-pill-questions').getAttribute('aria-selected')).toBe('true')
    expect(m.q('waiting-pill-questions').innerText).not.toContain('a-question')
    expect(m.q('waiting-pill-count-questions').innerText.trim()).toBe('1')
    expect(m.all('persons-queue-row-sess_worker-7:req_1')).toHaveLength(1)
  })

  /**
   * 🔴 **`alone` is a claim about the SCREEN** (305 §1). With an escalated row listed below it,
   * the live queue's *"Nothing needs you."* headline is false — and this is the exact
   * contradiction `304` filed, arriving through a third population.
   */
  it('🔴 the live queue stops claiming the screen is empty', async () => {
    await page.viewport(1440, 900)
    const m = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    // ⚑ **UI-009 (F052) · and the empty live list is not drawn above it at all** — no *Conversations
    // 0*, and no sentence about a list with nothing in it.
    expect(m.all('waiting-list-none')).toEqual([])
    // ⛔ **The intro names no population and no location since `403`**: the number folds
    // escalated questions AND requests that never travelled.
    expect(m.q('waiting-intro').innerText).toBe('1 thing needs you.')
    expect(m.q('waiting-intro').innerText).not.toContain('a-question')

    // ⛔ **The paired negative**: take the escalation away and the claim comes back.
    supply([])
    await nextTick()
    expect(m.q('waiting-list-none').innerText).toBe('No questions for you.')
  })

  /**
   * 🔴 **The sentence the live queue KEEPS is narrowed as well.** *"No conversation is frozen on a
   * permission or a question"* is a claim about every conversation there is, and this screen now
   * prints a list of questions escalated from conversations this window is not running directly
   * underneath it. ⛔ Two adjacent sentences, one denying what the other states.
   */
  it('🔴 the kept sentence says only what the list it labels can see', async () => {
    // ⚑ **UI-009** — with a row listed below, the live list is not drawn (above); the narrowed
    // sentence is what it says when a list below could not be read.
    supply(null, { decisions: [] })
    await page.viewport(1440, 900)
    const m = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    // A list that was not read whole says so, and claims nothing about what is in it.
    expect(m.q('waiting-list-short').innerText).toContain("Couldn't read all of this list")
    expect(m.all('waiting-list-none')).toEqual([])

    // ⛔ **The paired positive**: with the list read whole and empty, the claim comes back, and
    // the read line goes.
    supply([])
    await nextTick()
    expect(m.q('waiting-list-none').innerText).toBe('No questions for you.')
    expect(m.all('waiting-list-short')).toEqual([])
  })

  it('⛔ the count is the number of rows, unrounded, at twelve', async () => {
    supply(
      Array.from({ length: 12 }, (_unused, index) =>
        asked({ requestId: `req_${String(index)}`, askedBy: `sess_w${String(index)}` }),
      ),
    )
    await page.viewport(1440, 900)
    const m = mount(WaitingOnYou, {}, { width: 1440, height: 900 })
    await nextTick()
    expect(m.q('waiting-pill-count-questions').innerText.trim()).toBe('12')
    expect(m.all('persons-queue-row-sess_w11:req_11')).toHaveLength(1)
    // ⛔ **And the group's own header is NOT drawn here.** The label above it already names the
    // list and carries the number; a second heading and a second count in the same six inches is
    // three renderings of one fact.
    expect(m.all('persons-queue-count')).toEqual([])
    expect(m.all('persons-queue-heading')).toEqual([])
  })
})
