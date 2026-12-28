/** Room above what is brought to the top, so that it doesn't touch the edge. */
const GAP = 8
/** Room for the line right above the first answer. */
const LINE = 28

/**
 * Where the page rests: at its end, or higher up while a permission waits that is taller than the
 * page. It then shows what is asked together with the first answer; where both don't fit, the first
 * answer and the line above it. What follows them may stay below the edge. One that shows
 * whole stays where it is when something follows it, so that nothing moves its answers under a press.
 */
export function whereAQuestionShows(box: HTMLElement, item: string): number {
  const end = box.scrollHeight - box.clientHeight
  const card = box.querySelector(`.entry[data-item="${CSS.escape(item)}"]`)
  const answer = card?.querySelector('.permission-actions .btn')
  if (!card || !answer) return end
  // What floats over the box's lower end hides that much of it.
  const hidden = parseFloat(getComputedStyle(box).scrollPaddingBottom) || 0
  const [whole, view] = [
    answer.closest('[data-cy="permission-card"]')!.getBoundingClientRect(),
    box.getBoundingClientRect(),
  ]
  const isLast = [...box.querySelectorAll('.entry')].at(-1) === card
  if (!isLast && whole.top >= view.top && whole.bottom <= view.bottom - hidden) return box.scrollTop
  const zero = view.top - box.scrollTop
  const below = answer.getBoundingClientRect().bottom - zero
  const tops = ['permission-top', 'permission-one-file', 'permission-detail'].flatMap((part) => {
    const shown = card.querySelector(`[data-cy="${part}"]`)
    return shown === null ? [] : [shown.getBoundingClientRect().top - zero - GAP]
  })
  const asked = tops.find((top) => below + GAP - top <= box.clientHeight - hidden)
  return Math.min(end, asked ?? answer.getBoundingClientRect().top - zero - LINE)
}
