import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import CanonicalDocumentOverlay from '../../src/renderer/src/components/CanonicalDocumentOverlay.vue'
import type { ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

/**
 * 🔴 **640 · the one component three surfaces now open a document through.**
 *
 * ## ⛔ Why a suite of its own, when three suites already press the button
 *
 * ⚑ **`a-press-that-opens-the-document-it-names`, `the-documents-a-project-actually-produced` and
 * `work-report` each mount a real surface and press** — and all three passed the fold UNEDITED,
 * which is the evidence that the behaviour did not move. ⚠️ **What none of them can see is the
 * component itself**: they reach it through a pane, so a rule the overlay keeps for every surface
 * is measured only where that pane happens to exercise it.
 *
 * ## ⚠️ Every arm is paired
 *
 * 🔴 **A panel that never draws would pass half of this file** ([[a-positive-assertion-must-differ-from-the-default]]),
 * so each silence below is stated beside the same mount one fact over, where the panel DOES draw.
 */

afterEach(unmountAll)

/** ⚑ A resource id as `keepResource` mints one — `res_<32 hex>` (D-016). */
const A_RESOURCE_ID = 'res_4c2f0e1a111142228333444455556666'

const A_DOCUMENT: ResourceReading = {
  ok: true,
  form: 'markdown',
  resourceId: A_RESOURCE_ID,
  name: 'response.md',
  path: '/fictional/kept/response.md',
  text: '# the answer\n',
  bytes: 14,
}

/** A reader whose answer the test releases by hand, so the in-flight window can be driven. */
function heldReader(): {
  read: () => Promise<ResourceReading>
  release: (result: ResourceReading) => void
  asked: () => number
} {
  let resolve!: (result: ResourceReading) => void
  const answer = new Promise<ResourceReading>((it) => {
    resolve = it
  })
  let asked = 0
  return {
    read: () => {
      asked += 1
      return answer
    },
    release: resolve,
    asked: () => asked,
  }
}

function overlay(read?: (resourceId: string) => Promise<ResourceReading>) {
  const child = ref<{ open: (resourceId: string) => Promise<void> } | null>(null)
  const Wrapper = defineComponent({
    setup: () => () => h(CanonicalDocumentOverlay as never, { read, ref: child }),
  })
  const m = mount(Wrapper, {}, { width: 1200, height: 800 })
  return { m, open: (id: string) => child.value!.open(id) }
}

describe('640 §1 · the door — a surface with no reader opens nothing', () => {
  it('🔴 with a reader the panel is drawn, and without one the same press draws nothing', async () => {
    const { m, open } = overlay(async () => A_DOCUMENT)
    expect(m.all('canonical-document-viewer')).toHaveLength(0)
    await open(A_RESOURCE_ID)
    await nextTick()
    // ⛔ The positive half: the press really does put the panel on screen.
    expect(m.all('canonical-document-viewer')).toHaveLength(1)
    expect(m.q('canonical-document-name').textContent).toBe('response.md')

    // ⚑ **The paired negative, same component, one fact removed** — `106`: a surface mounted with
    // no door draws nothing rather than an empty panel.
    const without = overlay(undefined)
    await without.open(A_RESOURCE_ID)
    await nextTick()
    expect(without.m.all('canonical-document-viewer')).toHaveLength(0)
  })
})

describe('640 §2 · a slow read', () => {
  it('draws nothing until the file was read, and then the file', async () => {
    const reader = heldReader()
    const { m, open } = overlay(reader.read)
    void open(A_RESOURCE_ID)
    expect(m.all('canonical-document-viewer')).toHaveLength(0)
    reader.release(A_DOCUMENT)
    await nextTick()
    await nextTick()
    expect(m.all('canonical-document-viewer')).toHaveLength(1)
  })
})

describe('640 §3 · closing is the panel’s own gesture, and it clears the state', () => {
  it('⛔ the panel’s close button takes the overlay down, and a second open brings it back', async () => {
    const { m, open } = overlay(async () => A_DOCUMENT)
    await open(A_RESOURCE_ID)
    await nextTick()
    m.q('close-overlay').click()
    await nextTick()
    expect(m.all('canonical-document-viewer')).toHaveLength(0)
    // ⚑ **Closed, not broken**: the state was cleared rather than latched, so the next press works.
    await open(A_RESOURCE_ID)
    await nextTick()
    expect(m.all('canonical-document-viewer')).toHaveLength(1)
  })
})
