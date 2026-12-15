/**
 * The app's one copy to the clipboard. Resolves true when the text was copied, false when the
 * clipboard refused it; each place says what that means in its own words.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
