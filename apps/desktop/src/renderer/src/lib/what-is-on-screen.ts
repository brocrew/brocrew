/** Whatever stands for a card or a conversation carries its id in one of these. */
const ID = ['data-request-id', 'data-session-id', 'data-conversation'] as const
const ROWS = ID.map((name) => `[${name}]`).join(',')
/** Enough of a row to tell it from the others. */
const A_ROW = 160

/** How much of it can be seen: what a list has scrolled away, or cuts off, is not on the screen. */
function isInSight(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
  const { top, bottom, left, right } = element.getBoundingClientRect()
  const seen = { top: Math.max(0, top), bottom: Math.min(window.innerHeight, bottom) }
  if (right <= 0 || left >= window.innerWidth) return false
  for (let around = element.parentElement; around !== null; around = around.parentElement) {
    if (getComputedStyle(around).overflowY === 'visible') continue
    const box = around.getBoundingClientRect()
    seen.top = Math.max(seen.top, box.top)
    seen.bottom = Math.min(seen.bottom, box.bottom)
  }
  return seen.bottom - seen.top > Math.min(12, (bottom - top) / 2)
}

function saysOf(row: HTMLElement): string {
  const words = row.innerText.replace(/\s+/g, ' ').trim() || (row.ariaLabel ?? '')
  return words.length > A_ROW ? `${words.slice(0, A_ROW)}…` : words
}

/** The rows in sight, numbered from the top, each with the id the assistant's tools take. */
function rowsIn(place: Element | null): string[] {
  const seen = new Set<string>()
  return [...(place?.querySelectorAll<HTMLElement>(ROWS) ?? [])]
    .filter((row) => !row.matches('.conversation-pane') && isInSight(row))
    .flatMap((row) => {
      const name = ID.find((one) => row.hasAttribute(one))!
      const id = row.getAttribute(name)!
      if (id === '' || seen.has(id)) return []
      seen.add(id)
      return [
        `${String(seen.size)}. ${saysOf(row)} (${name === 'data-request-id' ? 'request' : 'conversation'} ${id})`,
      ]
    })
}

/**
 * What the person sees, for their assistant: the page, its rows in the order they stand there, the
 * list beside it, and who is at work. Read from the page itself, so that "the second one" is the
 * second one they see.
 */
export function whatIsOnScreen(
  page: string,
  atWork: readonly { readonly name: string; readonly sessionId: string }[],
): string {
  const sheet = [...document.querySelectorAll('.overlay-layer > *')].at(-1) ?? null
  const part = (title: string, lines: readonly string[]): string[] =>
    lines.length === 0 ? [] : ['', `${title}:`, ...lines]
  return [
    `Page: ${page}`,
    ...(sheet
      ? part('In the window open in front', rowsIn(sheet))
      : [
          ...part('On the page, from the top', rowsIn(document.querySelector('.shell > main'))),
          ...part('In the list at the left', rowsIn(document.querySelector('.shell > aside'))),
        ]),
    ...part(
      'At work now',
      atWork.map(({ name, sessionId }) => `- ${name} (conversation ${sessionId})`),
    ),
  ].join('\n')
}
