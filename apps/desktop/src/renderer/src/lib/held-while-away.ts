const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && target.type === 'text')

/** Whether the event could press something. Selecting, copying and typing in a box go on. */
function presses(event: Event): boolean {
  if (!(event instanceof KeyboardEvent)) return !isTextField(event.target)
  if (event.isComposing) return false
  return (
    event.key === 'Enter' ||
    event.key === 'Escape' ||
    (event.key === ' ' && !isTextField(event.target))
  )
}

function hold(event: Event): void {
  if (!presses(event)) return
  event.preventDefault()
  event.stopPropagation()
}

/**
 * What a part of the phone's page wears while it has no connection. Nothing in it can be pressed,
 * but what the person typed can still be selected and copied, which `inert` would not allow.
 */
export const HELD_WHILE_AWAY = {
  'data-held-while-away': '',
  onClickCapture: hold,
  onSubmitCapture: hold,
  onKeydownCapture: hold,
} as const
