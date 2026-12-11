import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ToastStack from '../../src/renderer/src/components/ToastStack.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { wearTheme } from '../../look/fixtures/themes'
import { contrast, mount, parseColor, unmountAll, type Rgba } from './harness'

/**
 * A toast's words, icon and box are all drawn from the content zone it sits in, so it reads under
 * every shipped theme: on a dark theme's page as well as on a light one.
 */

type Shipped = 'classic' | 'defined' | 'brocrew' | 'synthwave' | 'crew-night'

function wear(theme: Shipped): void {
  if (theme === 'classic') applyTheme(null)
  else wearTheme(theme)
}

afterEach(() => {
  unmountAll()
  for (const toast of useOverlays().toasts.value) useOverlays().dismiss(toast.id)
  applyTheme(null)
})

const canvas = document.createElement('canvas')
canvas.width = 1
canvas.height = 1
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

/** The bytes a stack of computed colours paints, bottom first, as the screen composites them. */
function painted(...layers: string[]): Rgba {
  ctx.clearRect(0, 0, 1, 1)
  for (const layer of layers) {
    ctx.fillStyle = '#000'
    ctx.fillStyle = layer
    ctx.fillRect(0, 0, 1, 1)
  }
  const d = ctx.getImageData(0, 0, 1, 1).data
  return [d[0]!, d[1]!, d[2]!, 1]
}

interface Toast {
  readonly page: string
  readonly box: string
  readonly words: string
  readonly icon: string
  readonly edge: string
}

async function aToast(theme: Shipped): Promise<Toast> {
  wear(theme)
  useOverlays().notify('Preview only — nothing was sent.')
  const m = mount(ToastStack, {}, { width: 400, height: 200 })
  await nextTick()
  const toast = m.q('toast')
  const probe = document.createElement('i')
  probe.style.color = 'var(--chat-bg)'
  m.q('toast-stack').append(probe)
  const style = getComputedStyle(toast)
  const read = {
    page: getComputedStyle(probe).color,
    box: style.backgroundColor,
    words: style.color,
    icon: getComputedStyle(toast.querySelector('.icon')!).color,
    edge: style.borderTopColor,
  }
  probe.remove()
  return read
}

describe('a toast reads under every shipped theme', () => {
  it.each(['crew-night', 'synthwave', 'classic', 'defined', 'brocrew'] as const)(
    'under %s, its words clear 4.5:1 and its icon 3:1 on its box over the page',
    async (theme) => {
      const t = await aToast(theme)
      const box = painted(t.page, t.box)
      const words = contrast(painted(t.page, t.box, t.words), box)
      const icon = contrast(painted(t.page, t.box, t.icon), box)
      expect(words, 'the toast’s sentence').toBeGreaterThanOrEqual(4.5)
      expect(icon, 'the toast’s icon').toBeGreaterThanOrEqual(3)
    },
  )

  it.each(['classic', 'defined', 'brocrew'] as const)(
    'under %s, whose paper is white, the box is the near-opaque white it always was',
    async (theme) => {
      const box = parseColor((await aToast(theme)).box)!
      expect(box.map((c) => Math.round(c * 1000) / 1000)).toEqual([255, 255, 255, 0.97])
    },
  )
})
