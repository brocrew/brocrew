import { nextTick } from 'vue'
import { expect } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { paneProps, record } from '../../test/dom/harness'
import { scene, crop, boxOf } from '../capture'
import { OPENING } from '../fixtures/conversation'
import { wearTheme } from '../fixtures/themes'

scene('phone-jump-latest', async (stage) => {
  wearTheme('brocrew')
  const held = record(OPENING)
  held.window.atTail = false
  const mounted = stage.mount(
    ConversationPane,
    paneProps({ record: held, touch: true, drawerOpen: false, onJumpToLatest: async () => {} }),
  )
  await nextTick()
  await document.fonts.ready
  expect(mounted.all('jump-to-latest')).toHaveLength(1)
  await crop('phone-jump-latest-control', boxOf(mounted.q('transcript'), mounted.q('composer-band')))
})
