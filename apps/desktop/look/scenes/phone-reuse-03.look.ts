import SideRail from '../../src/renderer/src/components/SideRail.vue'
import { scene, crop, boxOf } from '../capture'
import { WORKSPACE } from '../fixtures/rail'
import { listingOf } from '../../test/lib/listing-of'
import { settleTheRail } from '../../test/dom/ordinary-rail-rows.fixture'
import { providersBridge } from '../fixtures/providers'
import { arrived, inEachTheme, mountPhone, padded } from '../fixtures/phone-reuse'

/**
 * 🎨 **Finding 3 · the Waiting on you button and its count** — the phone's bottom tab and the Mac
 * rail's entry, with three waiting, read whole and read in part. Made-up counts.
 */
const STATES = [
  { name: 'whole', count: 3, partial: false },
  { name: 'partial', count: 3, partial: true },
] as const

scene('phone-reuse-03', async (stage) => {
  providersBridge()
  window.api = {
    ...window.api,
    runtime: { ...window.api?.runtime, listConversations: listingOf(async () => []) },
  } as never
  await inEachTheme(async (theme) => {
    for (const state of STATES) {
      const phone = mountPhone(stage, () => ({
        waitingCount: state.count,
        waitingPartial: state.partial,
      }))
      await arrived()
      const tabs = phone.host.querySelector<HTMLElement>('nav.phone-tabs')!
      const box = boxOf(tabs)
      await crop(`${theme}-phone-${state.name}`, { ...box, y: box.y - 60, height: box.height + 60 })
      phone.unmount()

      // The narrowest phone the shell is tested at: the tab must still fit its words and badge.
      const narrow = mountPhone(
        stage,
        () => ({ waitingCount: state.count, waitingPartial: state.partial }),
        {},
        undefined,
        320,
      )
      await arrived()
      const tab = narrow.host.querySelector<HTMLElement>('nav.phone-tabs button')!
      console.log(`320 px ${state.name}: tab content ${tab.scrollWidth} in ${tab.clientWidth}`)
      const narrowTabs = boxOf(narrow.host.querySelector<HTMLElement>('nav.phone-tabs')!)
      await crop(`${theme}-phone-320-${state.name}`, {
        ...narrowTabs,
        y: narrowTabs.y - 60,
        height: narrowTabs.height + 60,
      })
      narrow.unmount()

      const rail = stage.mount(
        SideRail,
        {
          open: [],
          activeId: null,
          place: 'waiting',
          workspaceFolder: WORKSPACE,
          needsYou: state.count,
          needsYouPartial: state.partial,
          queueLooked: true,
        },
        { width: 251.68, height: 400 },
      )
      await settleTheRail()
      await crop(`${theme}-mac-${state.name}`, padded(boxOf(rail.q('rail-waiting'))))
      rail.unmount()
    }
  })
})
