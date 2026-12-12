import { settleTicks } from '../helpers/test-timing'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { answerTheCatalogue } from './answered-catalogue'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, provide, ref, type Component } from 'vue'
import { SUPPORTED_PROVIDERS, providerDescriptor } from '@brobot2/shared'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import CapabilitiesSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import NoticeEntry from '../../src/renderer/src/components/NoticeEntry.vue'
import OwnInstructions from '../../src/renderer/src/components/OwnInstructions.vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { createAgentStore, type AgentStore } from '../../src/renderer/src/lib/agent-store'
import { instructionAskedSentence } from '../../src/renderer/src/lib/instruction-asked'
import {
  applyEvent,
  createTranscript,
  type NoticeItem,
  type TranscriptItem,
} from '../../src/renderer/src/lib/transcript'
import type { AgentInstructionsReading } from '../../src/shared/own-instructions'
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_LABEL,
  agentName,
  type AgentIdentities,
  type AgentIdentity,
  type Provider,
  type RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import { mount, visible, windowCleanup, type Mounted } from './harness'

/**
 * # 🔴 712 — an identity NAMED where a person reads it
 *
 * ⚑ `712`'s draw 8, on a real engine: a real `CapabilitiesSheet` over a real `createAgentStore`
 * (one fake bridge, answering with main's rules), the real transcript fold, and what a person
 * perceives — a line that is there or is not, where it sits, the register it wears, the words.
 * ⛔ Never a class alone.
 *
 * | § | ordered by | the claim | the control, planted in the same mount |
 * |---|---|---|---|
 * | 2 | **R41** (`707` GAP-5), draw 8 | the notice, the ask line and the capabilities sheet NAME an identity (`agentName`) — ⚑ the proposal card went with proposals (D-016) | the same mount with no roster, or with no display name: the slug stands |
 *
 * ⚠️ **What this file leaves to the node writer, on purpose:** `attention.ts`' `nameOf` and
 * `agent-store.ts`' remove/create sentences (draw 8 d, e) — `RuntimeScreen` is too big to mount, and
 * those are pure functions a node test reaches whole. ⛔ Draws 5, 6 and 9 build nothing to draw.
 *
 * ⚑ **The fixture's names are chosen so a slug can never pass for a name**: `project-manager` is
 * *Ada* (a different first letter, so the glyph that keeps the slug is a measurement) and
 * `bookkeeper` is *Pam*.
 */

afterEach(windowCleanup())

/** ⚑ What a person reads: the engine's own `innerText`, whitespace folded as a reader folds it. */
const said = (el: HTMLElement): string => el.innerText.replace(/\s+/g, ' ').trim()
const settle = (): Promise<void> => settleTicks(nextTick, { rounds: 5, timerMs: 10 })
const ev = (event: Record<string, unknown>): TranscriptEvent => event as unknown as TranscriptEvent

const ident = (slug: string, over: Partial<AgentIdentity> = {}): AgentIdentity =>
  ({
    id: `aid:${slug}`,
    slug,
    displayName: null,
    createdAt: 1_700_000_000_000,
    createdBy: null,
    provider: null,
    externalMcpServerIds: [],
    ...over,
  }) as unknown as AgentIdentity

/** ⚑ The roster §2 names by: *Ada* and *Pam*, beside two rows nobody has named. */
const NAMED = (): AgentIdentity[] => [
  ident('project-manager', { displayName: 'Ada' }),
  ident('bookkeeper', { displayName: 'Pam' }),
  ident('worker'),
  ident(DEFAULT_PROFILE_ID),
]
/** ⛔ The same four rows, and nobody has given any of them a name — the slug must stand. */
const UNNAMED = (): AgentIdentity[] => NAMED().map((one) => ({ ...one, displayName: null }))

/* ═══════════════════════════ the one fake bridge — main's rules ═══════════════════════════ */

interface World {
  roster: AgentIdentity[]
  /** What `agentInstructions` answers, or null for a refused read. */
  reading: AgentInstructionsReading | null
}
let world: World
const reset = (over: Partial<World> = {}): void => {
  world = {
    roster: [ident('worker', { provider: 'claude' }), ident('other', { provider: 'claude' })],
    reading: null,
    ...over,
  }
}

/**
 * ⚑ **A real `createAgentStore` over one fake bridge**, keyed by identity.
 */
function storeOver(): AgentStore {
  const bridge = {
    agentIdentities: async () =>
      ({
        identities: world.roster.map((one) => ({ ...one })),
        foldersWithoutARow: [],
        defaultApprovalMode: 'ask',
        use: [],
      }) as unknown as AgentIdentities,
    profiles: async () => world.roster.map((one) => one.slug),
    setAgentProvider: async (input: { profileId: string; provider: Provider | null }) => {
      const row = world.roster.find((one) => one.slug === input.profileId)
      if (row === undefined) return null
      world.roster = world.roster.map((one) =>
        one.slug === input.profileId ? { ...one, provider: input.provider } : one,
      )
      return { ...row, provider: input.provider, modelChoiceCleared: null }
    },
    agentInstructions: async () => {
      if (world.reading === null) throw new Error('no reading in this fixture')
      return world.reading
    },
  } as unknown as RuntimeBridge
  return createAgentStore(bridge)
}

interface Sheet extends Mounted {
  readonly store: AgentStore
  /** ⚑ Re-point the SAME mounted sheet at another identity — the `profileSlug` prop, changed. */
  point(slug: string): Promise<void>
}

/**
 * ⚑ **Mounted through a one-line host so `profileSlug` is a prop that can CHANGE** — `RuntimeScreen`
 * mounts this sheet with no `:key`, so a re-point is an update of the same instance, and that is the
 * path the sheet's reset is for.
 */
async function theSheet(slug: string): Promise<Sheet> {
  await page.viewport(720, 900)
  const store = storeOver()
  await store.load()
  const pointed = ref(slug)
  const catalogueClient = Object.create(desktopProviderApi, {
    providerCatalogue: { value: async () => SUPPORTED_PROVIDERS.map(providerDescriptor) },
  })
  const Host = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, catalogueClient)
      return () =>
        h(CapabilitiesSheet as Component, {
          profileSlug: pointed.value,
          runsOn: 'claude',
          store,
        })
    },
  })
  const m = mount(Host, {}, { width: 700, height: 880 })
  await settle()
  return {
    ...m,
    store,
    point: async (next: string) => {
      pointed.value = next
      await settle()
    },
  }
}

beforeAll(async () => {
  await answerTheCatalogue()
})

/* ═════════════════ §2 · R41 — every identity a person reads is NAMED ═════════════════ */

const RULES = 'Always run the gate before reporting.'
const AT = 1_700_000_200_000

/**
 * ⚑ **Standing rule 5 — the notice's sentences, pinned BY NAME** beside `instructionAskedSentence`.
 * ⛔ `PROPOSED_BY_SLUG` is what `main` printed for every reader, and what the fold still writes as
 * `text` for a reader with no roster.
 */
const PROPOSED_NAMED =
  'Ada proposed rules for Pam — 37 characters. Nothing is written until you approve it on that agent.'
const RELAYED_NAMED = 'Ada set rules for Pam (37 characters), saying you gave this rule.'
const PROPOSED_BY_SLUG =
  'project-manager proposed rules for bookkeeper — 37 characters. Nothing is written until you approve it on that agent.'

const asking = (ask: 'propose' | 'relay'): TranscriptEvent =>
  ev({
    type: 'instruction_proposed',
    askId: 'iprop_1',
    ask,
    about: 'bookkeeper',
    proposedBy: 'project-manager',
    text: RULES,
    why: 'three dispatches reported green without one',
  })

type Notice = NoticeItem & Pick<TranscriptItem, 'at'>

/** ⚑ The item the REAL fold makes of one ask. */
function foldedNotice(ask: 'propose' | 'relay'): Notice {
  const state = createTranscript()
  applyEvent(state, asking(ask), AT)
  const notices = state.items.filter((one) => one.kind === 'notice')
  expect(notices).toHaveLength(1)
  return notices[0] as Notice
}

describe('712 §2a · R41 — the notice about an identity’s rules names both identities', () => {
  it('🔴 the fold’s item, drawn with the roster: “Ada proposed rules for Pam” — and without one, the slugs', async () => {
    await page.viewport(900, 600)
    expect(RULES.length).toBe(37)
    const item = foldedNotice('propose')
    // ⚑ The premise: the fold carries the FACTS, and its own text is the roster-less sentence — so
    // a surface that drew `text` would draw the slugs, and the named sentence cannot be that fallback.
    expect(item.instructionAsked).toEqual({
      proposedBy: 'project-manager',
      about: 'bookkeeper',
      ask: 'propose',
      characters: 37,
    })
    expect(item.text).toBe(PROPOSED_BY_SLUG)
    expect(instructionAskedSentence(item.instructionAsked!, NAMED())).toBe(PROPOSED_NAMED)

    const named = mount(NoticeEntry, { item, identities: NAMED() }, { width: 860 })
    const what = named.q('what-the-notice-says')
    expect(visible(what)).toBe(true)
    expect(said(what)).toBe(PROPOSED_NAMED)
    expect(said(what).startsWith('Ada proposed rules for Pam — ')).toBe(true)
    expect(said(named.host)).not.toContain('project-manager')
    expect(what.title).toBe(PROPOSED_NAMED)

    // ⛔ THE CONTROL, the same item one fact over: no roster has landed — the slug stands.
    const bare = mount(NoticeEntry, { item, identities: null }, { width: 860 })
    expect(said(bare.q('what-the-notice-says'))).toBe(PROPOSED_BY_SLUG)
    // ⛔ …and a roster with no display names is the same answer.
    const unnamed = mount(NoticeEntry, { item, identities: UNNAMED() }, { width: 860 })
    expect(said(unnamed.q('what-the-notice-says'))).toBe(PROPOSED_BY_SLUG)
  })

  it('🔴 a relayed ask: “Ada set rules for Pam”', async () => {
    await page.viewport(900, 600)
    const item = foldedNotice('relay')
    const m = mount(NoticeEntry, { item, identities: NAMED() }, { width: 860 })
    expect(said(m.q('what-the-notice-says'))).toBe(RELAYED_NAMED)
    expect(said(m.q('what-the-notice-says'))).toBe(
      instructionAskedSentence(item.instructionAsked!, NAMED()),
    )
  })

  it('🔴 through the TRANSCRIPT: its roster reaches the notice; the notice beside it does not move', async () => {
    await page.viewport(900, 1400)
    const state = createTranscript()
    applyEvent(state, asking('propose'), AT)
    // ⚑ The control row — a notice with no identity in it, whose words must not change.
    applyEvent(state, ev({ type: 'turn', state: 'interrupted' }), AT + 2)
    const control = state.items.filter((one) => one.kind === 'notice').map((one) => one.text)
    expect(control).toHaveLength(2)
    const aside = control[1]!

    const noticesOf = (m: Mounted): string[] => m.all('what-the-notice-says').map(said)

    const named = mount(
      TranscriptView,
      { items: state.items, ownAgent: null, identities: NAMED() },
      { width: 860, height: 1300 },
    )
    await settle()
    expect(noticesOf(named)).toEqual([PROPOSED_NAMED, aside])

    const bare = mount(
      TranscriptView,
      { items: state.items, ownAgent: null, identities: null },
      { width: 860, height: 1300 },
    )
    await settle()
    expect(noticesOf(bare)).toEqual([PROPOSED_BY_SLUG, aside])
  })
})

/* ─────────────── §2c · the ask line on an identity's own rules ─────────────── */

const ASKED: AgentInstructionsReading = {
  own: { identity: 'bookkeeper', versions: [] },
  waiting: [
    {
      asked: {
        type: 'instruction_proposed',
        askId: 'iprop_1',
        ask: 'propose',
        about: 'bookkeeper',
        proposedBy: 'project-manager',
        text: RULES,
        why: 'three dispatches reported green without one',
      },
      conversation: 'sess_2',
      at: AT,
    },
  ],
  readAt: AT + 100_000,
}

/** ⚑ The line's words for a name — built the way the component builds it, date in the reader's locale. */
const askLine = (name: string): string =>
  `${name} asked to set these rules · ${new Date(AT).toLocaleString()}`

describe('712 §2c · R41 — the ask on an identity’s own rules names the agent that asked', () => {
  /** ⚑ `own-instructions.dom.test.ts`' double — with a roster ref, or (its own shape) with none. */
  const storeWith = (roster: AgentIdentity[] | null | 'no-field'): AgentStore => {
    const identities =
      roster === 'no-field'
        ? {}
        : {
            identities: ref(
              roster === null
                ? null
                : ({
                    identities: roster,
                    foldersWithoutARow: [],
                    defaultApprovalMode: 'ask',
                    use: [],
                  } as unknown as AgentIdentities),
            ),
          }
    return {
      instructionsFor: async () => ASKED,
      instruct: async () => null,
      decideInstruction: async () => ({ outcome: 'taken' as const }),
      ...identities,
    } as unknown as AgentStore
  }

  const opened = async (store: AgentStore): Promise<Mounted> => {
    await page.viewport(760, 900)
    const m = mount(
      OwnInstructions,
      { profileSlug: 'bookkeeper', store },
      { width: 760, height: 900 },
    )
    await nextTick()
    await nextTick()
    return m
  }
  const who = (m: Mounted): string =>
    said(m.q('own-instructions-ask-iprop_1').querySelector('.ask-who') as HTMLElement)

  it('🔴 a store holding the roster: “Ada asked to set these rules”', async () => {
    const m = await opened(storeWith(NAMED()))
    expect(visible(m.q('own-instructions-ask-iprop_1'))).toBe(true)
    expect(who(m)).toBe(askLine('Ada'))
  })

  it('⚑ THE CONTROL — a double with NO roster field at all (the old double’s shape): no throw, the slug', async () => {
    const m = await opened(storeWith('no-field'))
    expect(who(m)).toBe(askLine('project-manager'))
  })

  it('⚑ THE CONTROL, same mount one fact over — the roster lands after the ask is drawn, and the line follows it', async () => {
    const store = storeWith(null)
    const m = await opened(store)
    expect(who(m)).toBe(askLine('project-manager'))
    ;(store.identities as unknown as { value: unknown }).value = {
      identities: NAMED(),
      foldersWithoutARow: [],
      defaultApprovalMode: 'ask',
      use: [],
    }
    await nextTick()
    expect(who(m)).toBe(askLine('Ada'))
  })

  it('🔴 inside the capabilities sheet, over the REAL store: the ask names Ada, on Pam’s sheet; unnamed, the slug', async () => {
    reset({ roster: NAMED(), reading: ASKED })
    const m = await theSheet('bookkeeper')
    expect(said(m.q('capabilities-title'))).toBe('Pam')
    expect(who(m)).toBe(askLine('Ada'))
    // ⛔ One fact over, same mount: the names taken away and the roster re-read.
    world.roster = UNNAMED()
    await m.store.load()
    await settle()
    expect(said(m.q('capabilities-title'))).toBe('bookkeeper')
    expect(who(m)).toBe(askLine('project-manager'))
  })
})

/* ─────────────── §2d · the capabilities sheet, named ─────────────── */

/**
 * ⚑ **Standing rule 5 — the sheet's sentences, pinned BY NAME for Ada** beside the builders the
 * controls below use; a builder that drifted from the component fails here first.
 */

function namedSentences(m: Mounted): Record<string, string> {
  return {
    title: said(m.q('capabilities-title')),
  }
}
function sentencesFor(name: string): Record<string, string> {
  return { title: name }
}

describe('712 §2d · R41 — the capabilities sheet names the identity it is about; the KEY stays a slug', () => {
  it('🔴 project-manager named Ada: the title and the servers sentence say Ada — the glyph and the Slug row keep the key', async () => {
    reset({ roster: NAMED() })
    const m = await theSheet('project-manager')
    expect(visible(m.q('capabilities-title'))).toBe(true)
    expect(namedSentences(m)).toEqual(sentencesFor('Ada'))
    // ⛔ The title a person reads first prints no slug at all…
    expect(said(m.q('capabilities-title'))).not.toContain('project-manager')
    // ⚑ …except where the slug is the KEY: the glyph (one derivation with StartAsAgent's —
    // a-name-the-app-mints-for-itself.dom.test.ts) and the Slug row.
    const glyph = m.host.querySelector('.sheet-glyph') as HTMLElement
    expect(visible(glyph)).toBe(true)
    expect(said(glyph)).toBe('P')
    expect('Ada'.slice(0, 1)).not.toBe('P')
    expect(said(m.q('capabilities-slug'))).toBe('project-manager')
  })

  it('⚑ THE CONTROL, same mount one fact over — the display name taken away: every one of those sentences carries the slug', async () => {
    reset({ roster: NAMED() })
    const m = await theSheet('project-manager')
    expect(namedSentences(m)).toEqual(sentencesFor('Ada'))
    world.roster = UNNAMED()
    await m.store.load()
    await settle()
    expect(namedSentences(m)).toEqual(sentencesFor('project-manager'))
    expect(said(m.host.querySelector('.sheet-glyph') as HTMLElement)).toBe('P')
  })

  it('⚑ THE CONTROL — re-pointed at `worker`, nobody named it: “worker”; at BroBot’s own row, unnamed: agentName’s label, “BroBot”', async () => {
    reset({ roster: NAMED() })
    const m = await theSheet('project-manager')
    expect(said(m.q('capabilities-title'))).toBe('Ada')

    await m.point('worker')
    expect(namedSentences(m)).toEqual(sentencesFor('worker'))
    expect(said(m.host.querySelector('.sheet-glyph') as HTMLElement)).toBe('W')

    await m.point(DEFAULT_PROFILE_ID)
    // ⚠️ The old inline rule — `identity?.displayName ?? profileSlug` — said `brobot` here: the one
    // place it parted from `agentName`, which answers the product's label for BroBot's slug.
    expect(DEFAULT_PROFILE_LABEL).toBe('BroBot')
    expect(agentName(DEFAULT_PROFILE_ID, UNNAMED())).toBe('BroBot')
    expect(namedSentences(m)).toEqual(sentencesFor('BroBot'))
    expect(said(m.q('capabilities-title'))).not.toBe(DEFAULT_PROFILE_ID)
    expect(said(m.q('capabilities-slug'))).toBe(DEFAULT_PROFILE_ID)
    expect(said(m.host.querySelector('.sheet-glyph') as HTMLElement)).toBe('B')
  })

  it('⚑ KEPT a slug — no row for BroBot’s slug: the title is its name, the sentence saying there is no such identity says the slug that was asked for', async () => {
    reset({ roster: NAMED().filter((one) => one.slug !== DEFAULT_PROFILE_ID) })
    const m = await theSheet(DEFAULT_PROFILE_ID)
    expect(said(m.q('capabilities-title'))).toBe('BroBot')
    const none = m.q('capabilities-no-row')
    expect(visible(none)).toBe(true)
    // ⚑ The slug, in the `<code>` it has always sat in — and the name nowhere in that sentence.
    // ⚠️ Read off the element rather than the sentence's punctuation: `.sheet-state` lays its
    // parts out as flex items, so `innerText` puts a break between the slug and its comma.
    expect(said(none).startsWith(`No agent called ${DEFAULT_PROFILE_ID}`)).toBe(true)
    expect(said(none.querySelector('code') as HTMLElement)).toBe(DEFAULT_PROFILE_ID)
    expect(said(none)).not.toContain(DEFAULT_PROFILE_LABEL)
    expect(m.all('capabilities-identity')).toHaveLength(0)
  })
})
