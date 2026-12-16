import RunFigures from '../../src/renderer/src/components/RunFigures.vue'
import { processMemoryWords } from '../../src/renderer/src/lib/process-memory'
import { scene, crop, boxOf } from '../capture'
import { providersBridge } from '../fixtures/providers'
import { RUNNING, memoryBridge, runningRows } from '../fixtures/phone-running'
import { arrived, boxOrWhole, inEachTheme, mountPhone, openStatus } from '../fixtures/phone-reuse'

/**
 * 🎨 **Finding 14 · each running agent's memory on Status** — the phone's figure beside each row,
 * and the Mac agent card's run figures for the first of them. Made-up figures.
 */
scene('phone-reuse-14', async (stage) => {
  providersBridge()
  await inEachTheme(async (theme) => {
    const rows = runningRows()
    const phone = mountPhone(
      stage,
      () => ({ conversations: rows, running: rows }),
      {},
      memoryBridge('measured'),
    )
    await openStatus(phone)
    const list = [...phone.host.querySelectorAll<HTMLElement>('.phone-status-row')]
    await crop(
      `${theme}-phone`,
      list.length > 0
        ? boxOf(list[0]!, list.at(-1)!)
        : boxOrWhole(phone.host.querySelector('[data-screen="status"]'), phone.host),
    )
    phone.unmount()

    const first = RUNNING[0]!
    const mac = stage.mount(
      RunFigures,
      {
        model: { value: first.model },
        effort: { value: first.reasoningEffort },
        memory: { value: processMemoryWords(first.bytes) },
        cardWords: true,
      },
      { width: 360, height: 32 },
    )
    mac.host.style.alignItems = 'center'
    mac.host.style.gap = '8px'
    mac.host.style.padding = '0 8px'
    mac.host.style.background = 'var(--panel)'
    await arrived()
    await crop(`${theme}-mac`, boxOf(mac.host))
    mac.unmount()
  })
})
