/** Read the selection before the browser changes it. Equal strings can be different messages. */
export function wholeDraftSelected(box: HTMLTextAreaElement | null): boolean {
  return (
    box !== null &&
    box.value.length > 0 &&
    box.selectionStart === 0 &&
    box.selectionEnd === box.value.length
  )
}

/** Vue reports the committed value once for an IME composition. Keep its first selection. */
export function draftInput() {
  let replaced = false
  return {
    beforeInput(event: InputEvent): void {
      replaced =
        wholeDraftSelected(event.currentTarget as HTMLTextAreaElement) ||
        (event.isComposing && replaced)
    },
    takeReplacement(): boolean {
      const result = replaced
      replaced = false
      return result
    },
  }
}
