import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import OwnInstructions from '../../src/renderer/src/components/OwnInstructions.vue'
import {
  NOBODY_HAS_WRITTEN_ONE,
  WHEN_SAVED_RULES_APPLY,
  WROTE_IT_MEANS,
  type AgentInstructionsReading,
} from '../../src/shared/own-instructions'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { ClientAgentApi } from '../../src/shared/client-agent-api'
import { createAgentStore, type AgentStore } from '../../src/renderer/src/lib/agent-store'
import { assertDrawn, drawnReady } from './drawn'
import { mount, unmountAll, type Mounted } from './harness'
import { throughTheClient } from './through-the-client'

/**
 * 🔴 **582 · the editor `HO-063` gap 4 asked for, DRAWN** — what a person actually sees when they
 * open an agent and look for the place their own rules go.
 *
 * ## ⛔ Why a dom test and not a render test
 *
 * ⚠️ **The claim the response makes is *"open an agent's sheet and there is a box for your rules"***,
 * and a `v-for` that renders nothing satisfies every source census ever written about it. ⛔ SSR
 * renders markup and has no layout, which is how `080` shipped a grey header past 2043 green tests
 * (`vitest.config.ts`' own note). ⚑ This asks the one question the string cannot.
 *
 * ## ⚠️ What it asserts and what it deliberately does not
 *
 * ⛔ **Properties a person can perceive, never a class name** (`a-scoped-class-matches-nothing-in-
 * another-component`): that the sentence about WHEN a rule takes effect is on screen and whole,
 * that a provenance is drawn from the table rather than from a word beside it, and that the control
 * a person presses to approve an agent's ask exists and reaches the store.
 */

/** A store that answers one reading and records what it was asked to write. */
function storeAnswering(reading: AgentInstructionsReading): {
  store: AgentStore
  wrote: { text: string; broughtBack?: number }[]
  decided: { askId: string; approve: boolean }[]
} {
  const wrote: { text: string; broughtBack?: number }[] = []
  const decided: { askId: string; approve: boolean }[] = []
  const store = {
    instructionsFor: async () => reading,
    instruct: async (_slug: string, text: string, broughtBack?: number) => {
      wrote.push({ text, ...(broughtBack === undefined ? {} : { broughtBack }) })
      return null
    },
    decideInstruction: async (askId: string, approve: boolean) => {
      decided.push({ askId, approve })
      return { outcome: 'taken' as const }
    },
  } as unknown as AgentStore
  return { store, wrote, decided }
}

const EMPTY: AgentInstructionsReading = {
  own: { identity: 'worker', versions: [] },
  waiting: [],
  readAt: 1_700_000_000_000,
}

const HELD: AgentInstructionsReading = {
  own: {
    identity: 'worker',
    versions: [
      {
        version: 2,
        text: 'Never force-push.',
        whoWroteIt: 'relayed-from-user',
        by: { who: 'an-agent', agent: 'sess_1' },
        conversation: 'sess_1',
        said: 'The person told me in this conversation',
        broughtBack: null,
        writtenAt: 1_700_000_100_000,
      },
      {
        version: 1,
        text: 'Read the README first.',
        whoWroteIt: 'a-person',
        by: { who: 'a-person' },
        conversation: null,
        said: null,
        broughtBack: null,
        writtenAt: 1_700_000_000_000,
      },
    ],
  },
  waiting: [
    {
      asked: {
        type: 'instruction_proposed',
        askId: 'iprop_1',
        ask: 'propose',
        about: 'worker',
        proposedBy: 'project-manager',
        text: 'Always run the gate before reporting.',
        why: 'three dispatches reported green without one',
      },
      conversation: 'sess_2',
      at: 1_700_000_200_000,
    },
  ],
  readAt: 1_700_000_300_000,
}

type ChangeListener = Parameters<NonNullable<RuntimeBridge['onChanged']>>[0]

/** A rules bridge the test announces changes through, as the main process does. */
function announcingBridge() {
  const listeners = new Set<ChangeListener>()
  return {
    listeners,
    announce: (what: Parameters<ChangeListener>[0]['what']) => {
      for (const listener of listeners) listener({ what })
    },
    bridge: {
      agentRulesUnread: async () => ({
        unread: false,
        seenThrough: 0,
        newestDirectVersion: 0,
      }),
      markAgentRulesSeen: async () => true,
      undoAgentRules: async () => null,
      onChanged: (listener: ChangeListener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
}

/** ⚑ The column this sheet actually has — `CapabilitiesSheet`'s own box, not a window. */
const SHEET = { width: 760, height: 900 }

/** Press a control once it is drawn. */
async function press(sheet: Pick<Mounted, 'host' | 'q'>, cy: string): Promise<void> {
  await expect.poll(() => sheet.host.querySelector(`[data-cy="${cy}"]`)).not.toBeNull()
  sheet.q(cy).click()
  await nextTick()
}

/** Open the versions list, then one version's row. */
async function openVersion(sheet: Pick<Mounted, 'host' | 'q'>, version: number): Promise<void> {
  await press(sheet, 'own-instructions-history')
  sheet
    .q(`own-instructions-version-${version}`)
    .querySelector<HTMLElement>('[data-cy="entry-open"]')!
    .click()
  await nextTick()
}

/**
 * ⛔ **The viewport is SHARED across this project's files** (`dom-project-viewport-is-shared`), so
 * it is set per test and put back in `afterEach`. ⚠️ Without it the box below is wider than the
 * page and every clip reported is `<body>`'s rather than the component's — which is what this file
 * measured on its first run.
 */
const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

describe('582 · the rules box a person writes in', () => {
  afterEach(async () => {
    unmountAll()
    await page.viewport(ORIGINAL.width, ORIGINAL.height)
  })

  const opened = async (
    reading: AgentInstructionsReading,
  ): Promise<Mounted & ReturnType<typeof storeAnswering>> => {
    await page.viewport(SHEET.width, SHEET.height)
    const parts = storeAnswering(reading)
    const box = mount(OwnInstructions, { profileSlug: 'worker', store: parts.store }, SHEET)
    // ⚠️ **Two ticks: one for the watch's `immediate` read, one for the render it causes.** A
    // single tick draws the loading state, which is a real state and not the one this file is
    // about.
    await nextTick()
    await nextTick()
    // ⛔ **The font, before any width is read** — `drawn.ts` refuses otherwise, because every
    // measurement would be the fallback's.
    await drawnReady()
    return { ...box, ...parts }
  }

  it('⛔ an agent nobody has written rules for says so, and offers the box anyway', async () => {
    const sheet = await opened(EMPTY)
    expect(sheet.q('own-instructions-empty').textContent?.trim()).toBe(NOBODY_HAS_WRITTEN_ONE)
    // ⚑ **The control exists in the empty state**, which is the whole of *there is somewhere to
    // write it now*: an editor a person only meets after somebody else has written something is
    // the door `HO-073` §3.1 says does not exist.
    await press(sheet, 'own-instructions-edit')
    assertDrawn(sheet.q('own-instructions-text'), 'the box a person types their rules into')
    assertDrawn(sheet.q('own-instructions-save'), 'the Save control')
  })

  it('🔴 the sentence about WHEN a rule takes effect is on screen, whole', async () => {
    const sheet = await opened(EMPTY)
    await press(sheet, 'own-instructions-edit')
    const said = sheet.q('own-instructions-when')
    // ⛔ **The sentence about when rules apply must not be half-read**: prose about WHEN a fact is
    // read is itself a fact, and a clipped version of it is wrong with the app doing the clipping.
    expect(said.textContent?.trim()).toBe(WHEN_SAVED_RULES_APPLY)
    assertDrawn(said, 'the sentence about when a rule takes effect')
  })

  it('the words about when rules apply do not say an open conversation misses them', async () => {
    const sheet = await opened(EMPTY)
    expect(sheet.q('own-instructions-empty').textContent).not.toContain('at its next conversation')
    await press(sheet, 'own-instructions-edit')
    const said = sheet.q('own-instructions-when').textContent ?? ''
    // An open conversation of this agent is given saved rules with its next turn, so the sheet
    // must not tell the person it is left out, or to repeat the rules in a message.
    expect(said).not.toContain('not one that is already running')
    expect(said).not.toContain('send it a message as well')
  })

  it('🔴 a relayed version says this app did not check the claim, from the TABLE', async () => {
    const sheet = await opened(HELD)
    await press(sheet, 'own-instructions-history')
    const newest = sheet.q('own-instructions-version-2')
    // ⛔ **Rendered from `WROTE_IT_MEANS` and not written beside the word** (standing rule 8) —
    // asserted by comparing against the table rather than against a string typed here.
    expect(newest.textContent).toContain(WROTE_IT_MEANS['relayed-from-user'])
    expect(newest.textContent).toContain('In use')
    // ⚑ **The agent's claim is drawn and labelled as a claim.**
    expect(newest.textContent).toContain('The person told me in this conversation')
    // ⚠️ **The older version is still there**, which is the property `HO-009` §1.2 makes the whole
    // point of the layer: *what the rule used to be* is on the screen a person reads.
    sheet
      .q('own-instructions-version-1')
      .querySelector<HTMLElement>('[data-cy="entry-open"]')!
      .click()
    await nextTick()
    expect(sheet.q('own-instructions-version-1').textContent).toContain('Read the README first.')
    assertDrawn(sheet.q('own-instructions-versions'), 'the version history')
  })

  it('⛔ an agent’s ask is drawn with its reasoning, and approving it reaches the store', async () => {
    const sheet = await opened(HELD)
    const ask = sheet.q('own-instructions-ask-iprop_1')
    expect(ask.textContent).toContain('project-manager')
    expect(ask.textContent).toContain('three dispatches reported green without one')
    expect(ask.textContent).toContain('Always run the gate before reporting.')
    assertDrawn(ask, 'the ask an agent made')
    sheet.q('own-instructions-approve-iprop_1').click()
    await nextTick()
    // ⛔ **`HO-009` §2.2's gate, measured at the control**: the only thing that writes a version is
    // a person pressing this.
    expect(sheet.decided).toEqual([{ askId: 'iprop_1', approve: true }])
  })

  it('⚑ Restore sends the OLD text forward and names the version it brought back', async () => {
    const sheet = await opened(HELD)
    await openVersion(sheet, 1)
    sheet.q('own-instructions-restore-1').click()
    await nextTick()
    expect(sheet.wrote).toEqual([])
    sheet.q('own-instructions-restore-confirm').click()
    await nextTick()
    // ⛔ **A revert APPENDS**, and the surface says which version came back — so the reverting is
    // itself revertable, which is what `HO-009` §1.2 asks for.
    expect(sheet.wrote).toEqual([{ text: 'Read the README first.', broughtBack: 1 }])
  })

  it.each([true, false])(
    'round 4: a rules notice refreshes history and keeps the local draft (notice resolves first: %s)',
    async (noticeResolvesFirst) => {
      const parts = storeAnswering(HELD)
      let latest = HELD
      parts.store.instructionsFor = async () => latest
      const { listeners, bridge } = announcingBridge()
      const sheet = mount(
        throughTheClient(OwnInstructions, bridge),
        { profileSlug: 'worker', store: parts.store },
        SHEET,
      )
      const editor = () => sheet.q('own-instructions-text') as HTMLTextAreaElement
      await press(sheet, 'own-instructions-edit')
      await expect.poll(() => editor().value).toBe('Never force-push.')
      editor().value = 'My unsaved rule'
      editor().dispatchEvent(new Event('input', { bubbles: true }))
      latest = {
        ...HELD,
        own: {
          ...HELD.own,
          versions: [
            { ...HELD.own.versions[0]!, version: 3, text: 'Rules saved elsewhere' },
            ...HELD.own.versions,
          ],
        },
        waiting: [],
      }
      expect(listeners.size).toBe(1)
      for (const listener of listeners) listener({ what: 'agents' })
      await expect
        .poll(() => sheet.q('own-instructions-newer-rules').textContent)
        .toContain('Rules saved elsewhere')
      expect(editor().value).toBe('My unsaved rule')

      const beforeReplace = latest
      let finishReplace!: (value: AgentInstructionsReading) => void
      const replaceReading = new Promise<AgentInstructionsReading>((resolve) => {
        finishReplace = resolve
      })
      parts.store.instructionsFor = () => replaceReading
      sheet.q('own-instructions-reload').click()
      await expect.poll(() => editor().disabled).toBe(true)
      latest = {
        ...beforeReplace,
        own: {
          ...beforeReplace.own,
          versions: [
            { ...beforeReplace.own.versions[0]!, version: 4, text: 'Latest outside rules' },
            ...beforeReplace.own.versions,
          ],
        },
      }
      let finishNotice!: (value: AgentInstructionsReading | null) => void
      const noticeReading = new Promise<AgentInstructionsReading | null>((resolve) => {
        finishNotice = resolve
      })
      parts.store.instructionsFor = () => noticeReading
      for (const listener of listeners) listener({ what: 'agents' })
      if (noticeResolvesFirst) {
        finishNotice(latest)
        await expect
          .poll(() => sheet.q('own-instructions-newer-rules').textContent)
          .toContain('Latest outside rules')
        finishReplace(beforeReplace)
      } else {
        finishReplace(latest)
        await expect.poll(() => editor().value).toBe('Latest outside rules')
        finishNotice(null)
        await noticeReading
        await nextTick()
      }
      await expect.poll(() => editor().value).toBe('Latest outside rules')
      sheet.q('own-instructions-cancel').click()
      await expect
        .poll(() =>
          sheet.q('own-instructions').querySelector('[data-cy="own-instructions-ask-iprop_1"]'),
        )
        .toBeNull()
    },
  )

  it('round 4: typing after Save is preserved when the saved reading arrives', async () => {
    const parts = storeAnswering(HELD)
    const instruct = vi.spyOn(parts.store, 'instruct')
    let savedReading!: (value: AgentInstructionsReading) => void
    const saved = new Promise<AgentInstructionsReading>((resolve) => {
      savedReading = resolve
    })
    let reading = Promise.resolve(HELD)
    parts.store.instructionsFor = () => reading
    const sheet = mount(OwnInstructions, { profileSlug: 'worker', store: parts.store }, SHEET)
    const editor = () => sheet.q('own-instructions-text') as HTMLTextAreaElement
    await press(sheet, 'own-instructions-edit')
    await expect.poll(() => editor().value).toBe('Never force-push.')
    editor().value = 'First saved edit'
    editor().dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    reading = saved
    sheet.q('own-instructions-save').click()
    await expect.poll(() => parts.wrote.map(({ text }) => text)).toEqual(['First saved edit'])
    await press(sheet, 'own-instructions-edit')
    await expect.poll(() => editor().disabled).toBe(false)
    expect(
      sheet.q('own-instructions').querySelector('[data-cy="own-instructions-newer-rules"]'),
    ).toBeNull()
    editor().value = 'My next edit'
    editor().dispatchEvent(new Event('input', { bubbles: true }))
    savedReading({
      ...HELD,
      own: {
        ...HELD.own,
        versions: [
          { ...HELD.own.versions[0]!, version: 3, text: 'First saved edit' },
          ...HELD.own.versions,
        ],
      },
    })
    await saved
    await nextTick()
    await nextTick()
    expect(editor().value).toBe('My next edit')
    sheet.q('own-instructions-save').click()
    await expect
      .poll(() => instruct.mock.calls[1])
      .toEqual(['worker', 'My next edit', undefined, { expectedVersion: 3 }])
  })

  it('a rules proposal made, then refused, elsewhere shows on the open sheet', async () => {
    const parts = storeAnswering(HELD)
    let latest: AgentInstructionsReading = { ...HELD, waiting: [] }
    parts.store.instructionsFor = async () => latest
    const { bridge, announce } = announcingBridge()
    const sheet = mount(
      throughTheClient(OwnInstructions, bridge),
      { profileSlug: 'worker', store: parts.store },
      SHEET,
    )
    const ask = () =>
      sheet.q('own-instructions').querySelector('[data-cy="own-instructions-ask-iprop_1"]')
    await expect
      .poll(() => sheet.q('own-instructions-current').textContent)
      .toContain('Never force-push.')
    expect(ask()).toBeNull()
    // An agent proposes rules for this profile. The main process records the request and sends
    // the notice for what a person is asked (`instruction_proposed`), not an agents notice.
    latest = HELD
    announce('persons')
    await expect.poll(ask).not.toBeNull()
    // The person refuses it from Waiting on you: the same notice (`instruction_settled`).
    latest = { ...HELD, waiting: [] }
    announce('persons')
    await expect.poll(ask).toBeNull()
  })

  it('a restore refused for newer rules does not say the agent is gone', async () => {
    let current = HELD
    // The main process writes nothing and answers null when the version a save was based on is no
    // longer the newest (commitOwnInstructions); the agent itself still exists.
    const instructAgent = vi.fn(async (input: { baseline?: { expectedVersion: number } }) =>
      input.baseline?.expectedVersion === current.own.versions[0]?.version ? current : null,
    )
    const store = createAgentStore({
      agentInstructions: async () => current,
      instructAgent,
    } as unknown as ClientAgentApi)
    const { bridge, announce } = announcingBridge()
    const sheet = mount(
      throughTheClient(OwnInstructions, bridge),
      { profileSlug: 'worker', store },
      SHEET,
    )
    const versions = () => sheet.q('own-instructions-versions').textContent
    await openVersion(sheet, 1)
    await expect.poll(versions).toContain('Read the README first.')
    sheet.q('own-instructions-restore-1').click()
    await nextTick()
    // Another agent replaces the rules while the person looks at the restore preview.
    const [newest, ...older] = HELD.own.versions
    current = {
      ...HELD,
      own: {
        ...HELD.own,
        versions: [{ ...newest!, version: 3, text: 'Newer rules' }, newest!, ...older],
      },
    }
    announce('agents')
    await expect.poll(versions).toContain('Version 3')
    sheet.q('own-instructions-restore-confirm').click()
    await expect.poll(() => instructAgent.mock.calls.length).toBe(1)
    const refusal = () =>
      sheet.q('own-instructions').querySelector('[data-cy="own-instructions-refusal"]')
    await expect.poll(refusal).not.toBeNull()
    expect(refusal()?.textContent).not.toContain('There is no agent identity')
  })

  it('⚠️ the box does not scroll the page sideways, at the width this sheet actually has', async () => {
    const sheet = await opened(HELD)
    // ⛔ **A pasted operating model is long and has no spaces to break on**, so the one thing a
    // person can perceive going wrong here is a sideways scroll on the sheet behind it. ⚑ Asserted
    // on the box rather than on a class name.
    const root = sheet.q('own-instructions')
    expect(root.scrollWidth).toBeLessThanOrEqual(SHEET.width)
  })
})
