/** Room above what is brought to the top, so that it doesn't touch the edge. */
const GAP = 8
/** Room for the line right above the first answer. */
const LINE = 28

/**
 * Where the page rests: at its end, or higher up while a permission waits that is taller than the
 * page. It then shows what is asked together with the first answer; where both don't fit, the first
 * answer and the line above it. What follows them may stay below the edge.
 */
export function whereAQuestionShows(box: HTMLElement, item: string | null): number {
  const end = box.scrollHeight - box.clientHeight
  if (item === null) return end
  const card = box.querySelector(`.entry[data-item="${CSS.escape(item)}"]`)
  const answer = card?.querySelector('.permission-actions .btn')
  if (!card || !answer) return end
  const zero = box.getBoundingClientRect().top - box.scrollTop
  const below = answer.getBoundingClientRect().bottom - zero
  const tops = ['permission-action', 'permission-detail'].flatMap((part) => {
    const shown = card.querySelector(`[data-cy="${part}"]`)
    return shown === null ? [] : [shown.getBoundingClientRect().top - zero - GAP]
  })
  const asked = tops.find((top) => below + GAP - top <= box.clientHeight)
  return Math.min(end, asked ?? answer.getBoundingClientRect().top - zero - LINE)
}
