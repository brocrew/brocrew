import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { ALLOW_FOR_THIS_CONVERSATION } from '../../src/renderer/src/lib/permission-offer'
import { whatThisAnswerDoes } from '../../src/renderer/src/lib/user-input-offer'

import { aFrozenCardWorld, text } from './a-frozen-permission-card.fixture'
import { assertDrawn } from './drawn'
import { META, visible, windowCleanup, type Mounted } from './harness'

/**
 * The conversation's grant says which rule it installs, in plain words under its button and as the
 * provider writes it under Details, in the conversation and on Waiting on you. The card is the
 * render suite's literal, which its §0 pins to the one the real Claude adapter publishes.
 */

afterEach(windowCleanup())

/* ------------------------------------------------------------------ the words, verbatim ONCE */

/** ⚑ `main`'s line under the conversation grant — kept where no rule is carried. */
const MAINS_LINE = 'In this conversation: what the provider’s rule covers.'
/** ⚑ The CLI's own row for a read outside the folder (`736` §1), with the rule kept beside it. */
const READ_SAID = 'reading from /elsewhere (Read(//elsewhere/**))'
/** ⚑ The line under the conversation grant where the card names its rule. */
const THE_LINE = 'In this conversation: reading from /elsewhere.'
/** ⚑ The card's and Home's disclosure. */
const DISCLOSED = `for this conversation, its grant covers: ${READ_SAID}`

/* ------------------------------------------------------------------ the card */

type PermissionRequest = Extract<TranscriptEvent, { type: 'permission_request' }>

/** ⚑ A Claude read outside the folder — the render suite's literal, pinned there to the adapter. */
const READ_OUTSIDE: PermissionRequest = {
  type: 'permission_request',
  id: 'tu_read',
  kind: 'command',
  action: 'Read',
  detail: '/elsewhere/n.txt',
  scope: {
    cwd: '/tmp/x',
    paths: ['/elsewhere/n.txt'],
    networkHosts: [],
    persistence: 'session',
    grants: { allow_for_session: [{ kind: 'tool', tool: 'Read', content: '//elsewhere/**' }] },
    amendments: [],
    availableDecisions: ['allow', 'allow_for_session', 'deny', 'cancel'],
    underDisclosed: false,
    approvalMode: 'ask',
  },
}

/** ⚑ The same card with no `grants` — a row written before `736`, one fact over. */
function withoutGrants(card: PermissionRequest): PermissionRequest {
  const { grants: _dropped, ...scope } = card.scope
  void _dropped
  return { ...card, scope }
}

/* ------------------------------------------------------------------ mounting */

const { pane, homeRow, home } = aFrozenCardWorld(META, 'what is in the notes over in /elsewhere?')

/** ⚑ The word on a button — its `<strong>`. */
const wordOf = (button: HTMLElement): HTMLElement => {
  const strong = button.querySelector<HTMLElement>('strong')
  expect(strong, 'the button has no word').not.toBeNull()
  return strong!
}

async function openDetails(m: Mounted): Promise<void> {
  m.q('permission-details').querySelector('summary')!.click()
  await nextTick()
}

/** ⚑ Home's line under its conversation grant — the one button whose word is its word. */
function homesGrantLine(m: Mounted): HTMLElement {
  const buttons = [
    ...m
      .q('attention-request-sess_home')
      .querySelectorAll<HTMLElement>('[data-permission-decision]'),
  ].filter((button) => text(wordOf(button)) === ALLOW_FOR_THIS_CONVERSATION)
  expect(buttons, 'Home draws one conversation grant').toHaveLength(1)
  const line = buttons[0]!.querySelector<HTMLElement>('small')
  expect(line, 'no line under the conversation grant').not.toBeNull()
  return line!
}

/** ⚑ What Home's projection says under the conversation grant — the other surface of the join. */
function homeSays(card: PermissionRequest): string {
  const grant = homeRow(card).decisions.find(
    (one) => one.kind === 'permission' && one.decision.outcome === 'allow_for_session',
  )
  if (grant === undefined) throw new Error('Home offers no conversation grant')
  return whatThisAnswerDoes(grant)
}

/* ------------------------------------------------------------------ §1 · the conversation */

describe('§1 · a Claude conversation at 972 px, frozen on a read outside the folder', () => {
  it('🔴 the line under *Allow for this conversation* names the folder in the CLI’s words, and the `conversation grant` row says it — each drawn whole', async () => {
    const m = await pane(READ_OUTSIDE)
    // ⚑ The premise, off the pane: the card is up, asking for the read, with its grant.
    expect(visible(m.q('permission-card'))).toBe(true)
    const button = m.q('permission-allow_for_session')
    expect(text(wordOf(button))).toBe('Allow for this conversation')
    expect(visible(button)).toBe(true)

    const line = m.q('permission-does-allow_for_session')
    // ⛔ `main`: *"… what the provider’s own rule for it covers, for this conversation"*.
    expect.soft(text(line)).toBe(THE_LINE)
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'the line under the conversation grant', m.host)
    // ⚑ The join: the card's line is the line Home's projection says for the same request.
    expect(text(line)).toBe(homeSays(READ_OUTSIDE))

    await openDetails(m)
    const covers = m.q('permission-grant-covers')
    // ⛔ `main`: *"for this conversation, its grant covers: Read(//elsewhere/**)"*.
    expect.soft(text(covers)).toBe(DISCLOSED)
    expect(visible(covers)).toBe(true)
    assertDrawn(covers, 'the `conversation grant` row', m.host)
  })

  it('⚑ THE CONTROL — the same card with no `grants` (a row before `736`) keeps `main`’s line, drawn whole, and no `conversation grant` row', async () => {
    const m = await pane(withoutGrants(READ_OUTSIDE))
    expect(visible(m.q('permission-card'))).toBe(true)
    const line = m.q('permission-does-allow_for_session')
    expect(text(line)).toBe(MAINS_LINE)
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'the line under the conversation grant', m.host)
    expect(text(line)).toBe(homeSays(withoutGrants(READ_OUTSIDE)))
    // ⚑ No disclosure row — beside a reading the same card does hold: its persistence.
    expect(m.all('permission-grant-covers')).toEqual([])
    expect(text(m.q('permission-persistence'))).toBe('session')
  })
})

/* ------------------------------------------------------------------ §2 · Home */

describe('§2 · Home at 972 px — the same request’s row', () => {
  it('🔴 the effect under *Allow for this conversation* names the folder, and the scope line says it — each drawn whole', async () => {
    const m = await home(homeRow(READ_OUTSIDE))
    const line = homesGrantLine(m)
    // ⛔ `main`: *"… what the provider’s own rule for it covers, for this conversation"*.
    expect.soft(text(line)).toBe(THE_LINE)
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'Home’s line under the conversation grant', m.host)

    await openDetails(m)
    const said = m.all('permission-grant-covers')
    expect(said, 'Home says what the grant covers once').toHaveLength(1)
    // ⛔ `main`: *"for this conversation, its grant covers: Read(//elsewhere/**)"*.
    expect.soft(text(said[0]!)).toBe(DISCLOSED)
    expect(visible(said[0]!)).toBe(true)
    assertDrawn(said[0]!, 'Home’s scope line for the grant', m.host)
  })

  it('⚑ THE CONTROL — the same card with no `grants`: `main`’s line, drawn whole, and no scope line for the grant', async () => {
    const m = await home(homeRow(withoutGrants(READ_OUTSIDE)))
    const line = homesGrantLine(m)
    expect(text(line)).toBe(MAINS_LINE)
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'Home’s line under the conversation grant', m.host)
    expect(m.all('permission-grant-covers')).toEqual([])
    expect(text(m.q('permission-persistence'))).toBe('session')
  })
})
