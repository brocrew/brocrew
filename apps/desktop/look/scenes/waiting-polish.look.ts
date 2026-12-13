import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import { aWaitingPageWithEveryCard } from '../../test/dom/a-waiting-page-with-every-card'
import { boxOf, crop, scene } from '../capture'
import { settle } from '../fixtures/window'

scene('waiting-polish', async (stage) => {
  const m = await aWaitingPageWithEveryCard(stage.width, stage.height, true)
  const phase = import.meta.env['LOOK_PHASE'] ?? 'capture'
  if (import.meta.env['LOOK_PANEL'] !== 'true') {
    // Each card sits in its own list: let the page's reads land, then open that list.
    await settle()
    m.q('waiting-pill-work').click()
    await settle()
    // The stalled list is a wrapper with no box of its own; its row is what is drawn.
    await crop(`stopped-${phase}`, boxOf(m.q('persons-queue-stall')))
    m.q('waiting-pill-todo').click()
    await settle()
    const todo = m.q('waiting-todo-req_todo').closest('.wait')!
    todo.scrollIntoView({ block: 'center' })
    await new Promise((done) => requestAnimationFrame(done))
    await crop(`todo-card-${phase}`, boxOf(todo))
    m.q('waiting-on-you').scrollTop = 0
    window.scrollTo(0, 0)
  }
  if (import.meta.env['LOOK_PANEL'] === 'true') {
    const panel = stage.mount(OverlayHost, { label: 'Sample report' })
    await crop(`panel-${phase}`, boxOf(panel.q('persons-queue')))
  }
})
