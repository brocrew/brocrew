import { afterEach, beforeEach, expect, it } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import { handOver, SAVED_DRAFTS } from '../../src/renderer/src/lib/kept-drafts'
import { newAgentDraftSlot, type SavedDrafts } from '../../src/shared/saved-drafts'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('a profile removed since the last run takes its unsent brief with it', async () => {
  // The last run quit with two "start as agent" sheets' words kept: one for Editor, which is still a
  // profile here, and one for Writer, which has since been removed (its name is free to be used again).
  const kept: SavedDrafts = {
    drafts: [
      { slot: newAgentDraftSlot('editor'), text: 'A brief for Editor', attached: [] },
      { slot: newAgentDraftSlot('writer'), text: 'A brief for a removed profile', attached: [] },
    ],
  }
  const { saves, lastSave } = recordDraftSaves()
  // As main.ts does: the last run's drafts are handed to the screen before it draws.
  const Launched = defineComponent({
    setup() {
      provide(SAVED_DRAFTS, handOver(kept))
      return () => h(RuntimeScreen)
    },
  })
  mount(Launched, {}, { width: 1200, height: 800 })
  const slots = (): string[] => {
    lastSave()
    return saves.at(-1)?.drafts.map((draft) => draft.slot) ?? []
  }
  // Control: the restore has happened, and Editor's words are kept for its sheet.
  await expect.poll(slots).toContain(newAgentDraftSlot('editor'))

  // The window has read its profiles and its conversations since.
  changed({ what: 'agents' })
  changed({ what: 'conversations' })
  await expect.poll(slots).toContain(newAgentDraftSlot('editor'))
  expect(slots()).not.toContain(newAgentDraftSlot('writer'))
})
