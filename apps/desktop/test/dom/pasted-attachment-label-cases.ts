import { expect, it } from 'vitest'
import { nextTick } from 'vue'
import type { Mounted } from './harness'

export function registerPastedAttachmentLabelCases({
  installBridge,
  composer,
  WROTE,
  SIZE,
}: {
  installBridge: () => void
  composer: (props: Record<string, unknown>) => Mounted
  WROTE: string
  SIZE: { width: number; height: number; bytes: number }
}): void {
  it('🔴 the label comes from the PATH, so a record that lost its measurements is still a paste', async () => {
    // ⛔ **The queue restore, which the first version of this got wrong** (found by the review).
    // `overTheWire` maps `HandedPath` field by field, so a screenshot queued behind a running turn
    // and then *"put back in the composer"* comes back with NO `pasted` — and with a renderer-side
    // flag as the authority the chip reverted to the invented filename, the file glyph and
    // *"Don't send /…/pasted-….png"*: the three things §2 forbids, through one ordinary gesture.
    installBridge()
    const view = composer({ attachments: [{ path: WROTE, kind: 'file', outsideCwd: true }] })
    await nextTick()

    const chip = view.q('attached-file')
    expect(chip.textContent).toContain('an image you pasted')
    // ⚠️ One measurement lighter, and never a filename — which is the whole point of the fallback.
    expect(chip.textContent).not.toContain('1512 × 982')
    expect(chip.textContent).not.toContain('pasted-a3')
    expect(chip.closest('li')!.getAttribute('data-pasted')).toBe('true')
    expect(view.q('detach-file').getAttribute('title')).toBe('Don’t send the image you pasted')
  })

  it('shows a Windows-form pasted picture as a paste, not its generated filename', async () => {
    installBridge()
    const windowsPath = WROTE.replaceAll('/', '\\')
    const view = composer({ attachments: [{ path: windowsPath, kind: 'file', outsideCwd: true }] })
    await nextTick()

    const chip = view.q('attached-file')
    expect(chip.textContent).toContain('an image you pasted')
    expect(chip.textContent).not.toContain('pasted-a3')
    expect(chip.getAttribute('title')).toBe(windowsPath)
    expect(chip.closest('li')!.getAttribute('data-pasted')).toBe('true')
  })

  it('⚠️ …and a FOLDER with that name is still a folder', async () => {
    // ⛔ The name is main's own, but a folder called `pasted-<32 hex>.png` is a legal thing to
    // attach — and `kind` comes from `stat`, so the two facts together decide it.
    installBridge()
    const view = composer({ attachments: [{ path: WROTE, kind: 'directory', outsideCwd: true }] })
    await nextTick()

    const chip = view.q('attached-directory')
    expect(chip.textContent).not.toContain('an image you pasted')
    expect(chip.closest('li')!.getAttribute('data-pasted')).toBe('false')
    expect(chip.closest('li')!.querySelector('use')?.getAttribute('href')).toBe('#i-folder')
  })

  it('🔴 …and a FORGED measurement on an ordinary path decorates nothing', async () => {
    // ⛔ **`app:classify-attachments` applies no schema** and `captionHandedPaths` spreads what it is
    // given, so a `pasted` on an arbitrary path came back wearing main's authority — and the chip
    // trusted it enough to hide the real path behind *"an image you pasted"*. ⚑ The name is the
    // authority now, so the measurements can only ever decorate something that already says what it
    // is (232 §1's rule, held at the caption door as well as at the send door).
    installBridge()
    const view = composer({
      attachments: [{ path: '/work/alpha/id_rsa', kind: 'file', outsideCwd: false, pasted: SIZE }],
    })
    await nextTick()

    const chip = view.q('attached-file')
    expect(chip.textContent).toContain('id_rsa')
    expect(chip.textContent).not.toContain('an image you pasted')
    expect(chip.closest('li')!.getAttribute('data-pasted')).toBe('false')
  })

  it('⚑ …and the paired negative: an ordinary attachment still shows its FILENAME and a file glyph', async () => {
    // ⛔ Without this, a composer that had simply stopped showing filenames would satisfy every
    // assertion above and `216`'s chip would be gone rather than joined.
    installBridge()
    const view = composer({
      attachments: [{ path: '/work/alpha/notes.md', kind: 'file', outsideCwd: false }],
    })
    await nextTick()

    const chip = view.q('attached-file')
    expect(chip.textContent).toContain('notes.md')
    expect(chip.textContent).not.toContain('an image you pasted')
    const row = chip.closest('li')!
    expect(row.getAttribute('data-pasted')).toBe('false')
    expect(row.querySelector('use')?.getAttribute('href')).toBe('#i-file')
    expect(view.q('detach-file').getAttribute('title')).toBe('Don’t send /work/alpha/notes.md')
  })
}
