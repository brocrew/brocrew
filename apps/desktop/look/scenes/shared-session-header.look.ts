import { nextTick } from 'vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { META } from '../../test/dom/harness'
import { scene } from '../capture'

scene('shared-session-header', async (stage) => {
  for (const [index, status] of ['idle', 'waiting_permission', 'active'].entries()) {
    const mounted = stage.mount(
      SessionHeader,
      {
        session: META,
        status,
        facets: { doing: 'idle', being: 'live' },
        waiting: index,
      },
      { width: 1000, height: 140 },
    )
    mounted.host.style.position = 'absolute'
    mounted.host.style.left = '0'
    mounted.host.style.top = `${index * 150}px`
    mounted.host.style.flexDirection = 'column'
    await nextTick()
  }
})
