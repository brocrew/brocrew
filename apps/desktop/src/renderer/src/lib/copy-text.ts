/**
 * The app's one copy to the clipboard. Resolves true when the text was copied, false when the
 * clipboard refused it; each place says what that means in its own words.
 */
export async function copyText(text: string): Promise<boolean> {
  // The phone's page comes over plain http, where a browser offers no clipboard to write to.
  if (!navigator.clipboard) return copySelected(text)
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Copies as a person would: selects the text in a box nobody sees, then gives the focus back. */
function copySelected(text: string): boolean {
  const focused = document.activeElement
  const box = document.createElement('textarea')
  box.value = text
  // Read-only, so a phone opens no keyboard for it; at 16px, so an iPhone doesn't zoom in on it.
  box.readOnly = true
  box.setAttribute('aria-hidden', 'true')
  box.style.cssText = 'position: fixed; inset: 0 auto auto 0; font-size: 16px; opacity: 0;'
  document.body.append(box)
  try {
    box.focus({ preventScroll: true })
    box.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } finally {
    box.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
}
