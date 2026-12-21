import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CanonicalDocumentViewer from '../src/renderer/src/components/CanonicalDocumentViewer.vue'
import type { ResourceReading } from '../src/shared/runtime-ipc'

/**
 * 🔴 **510 · the panel behind the press that opens a document** — rendered. The press itself is in
 * `dom/the-id-this-app-hands-a-person.dom.test.ts`, where a report can be opened.
 *
 * A `.render.test.ts` because it imports SFCs: those are checked by `vue-tsc` under the web
 * project rather than by the node one.
 *
 * ⛔ **Every negative below is paired with a positive from the SAME render.** `not.toContain`
 * also passes against a component that rendered nothing at all, and this repo has found that
 * three times in one file.
 *
 * ⚠️ **Every assertion runs over markup with the template comments STRIPPED.** SSR emits them
 * verbatim, and a comment that quoted the words a negative names would make it pass for the wrong
 * reason.
 */

/** ⚑ A resource id as `keepResource` mints one — `res_<32 hex>` (D-016). */
const DOCUMENT = 'res_4c2f0e1a111142228333444455556666'

const panel = async (result: ResourceReading): Promise<string> => {
  const html = await renderToString(
    createSSRApp({ render: () => h(CanonicalDocumentViewer, { result }) }),
  )
  return html.replace(/<!--[\s\S]*?-->/g, '')
}

describe('510 · the panel a report’s document opens in', () => {
  // ─────────────────────────────────────────────────────────────────────────────────────────
  // §3 · the panel — the document, and each of the four refusals
  // ─────────────────────────────────────────────────────────────────────────────────────────

  it('🔴 the document is drawn on the app’s own paper, with Markdown and Raw', async () => {
    const html = await panel({
      ok: true,
      form: 'markdown',
      resourceId: DOCUMENT,
      name: 'response.md',
      path: '/fictional/kept/file',
      text: '# the answer\n\nall of it\n',
      bytes: 24,
    })
    // ⛔ **`DocumentBody` whole** — the document-viewer standard, and the same component every
    // other document in this app is read through.
    expect(html).toContain('data-cy="document-body"')
    expect(html).toContain('data-cy="doc-view-markdown"')
    expect(html).toContain('data-cy="doc-view-raw"')
    // ⚑ **The white island is the component's own** — `data-on-white`, not a second
    // `data-chat-theme` carrier, which `091` asserts there is exactly one of per surface.
    expect(html).toContain('data-on-white')
    expect(html).toContain('response.md')
    expect(html).toContain(DOCUMENT)
    expect(html).not.toContain('data-cy="canonical-document-refusal"')
  })

  it('⛔ each of the three refusals says a different true thing, and none of them says the others', async () => {
    const said = new Map<string, string>()
    for (const reason of ['no-such-resource', 'no-store', 'unreadable'] as const) {
      const html = await panel({ ok: false, reason })
      expect(html, reason).toContain('data-cy="canonical-document-refusal"')
      // ⚑ The paired positive: no paper is drawn, so the refusal is instead of the document
      // rather than beside it.
      expect(html, reason).not.toContain('data-cy="document-body"')
      said.set(reason, html.slice(html.indexOf('canonical-document-refusal')))
    }
    // 🔴 **Three distinct sentences** (D-016; R-07 removed the fourth, `changed`). A vocabulary whose members can render the same words is a
    // vocabulary with fewer members than it claims — `an-enumeration-whose-members-must-differ`.
    expect(new Set(said.values()).size).toBe(3)
    // ⛔ **And `unreadable` must not promise the file is gone.** ⚑ **517 · `documentBytes` now
    // tells absent from present-but-unreadable apart** (HO-043 §1.5) and this door still folds the
    // two, deliberately — both end with a person going to look — so the word must keep covering a
    // file that is sitting there and too large.
    expect(said.get('unreadable')).not.toContain('is gone')
    expect(said.get('unreadable')).toContain('read this file')
  })

  it('⚠️ a reason this panel has never heard of still reads as something true', async () => {
    // ⛔ A `.brobot` bundle is `.passthrough()`d and `toPersistedEvents` casts, so a word from a
    // build this one has never met is bytes rather than a hypothesis — `403`'s fallback rule.
    const html = await panel({
      ok: false,
      reason: 'the-sun-went-out',
    } as unknown as ResourceReading)
    expect(html).toContain('That file could not be opened.')
  })
})
