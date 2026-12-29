import { nextTick } from 'vue'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { EVERY_TEXT } from '../../test/dom/a-page-that-uses-every-text'
import { boxOf, crop, scene } from '../capture'
import { wearTheme } from '../fixtures/themes'

/** One page with every kind of text, in each theme the app ships. */
scene('page-in-every-theme', async (stage) => {
  const page = stage.mount(
    DocumentBody,
    { source: EVERY_TEXT, filename: 'shelves.md' },
    { width: 560 },
  )
  for (const look of ['classic', 'defined', 'brocrew', 'synthwave', 'crew-night'] as const) {
    applyTheme(null)
    if (look !== 'classic') wearTheme(look)
    await nextTick()
    await crop(`page-${look}`, boxOf(page.host))
  }
})
