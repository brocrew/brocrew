import { isWindowPlace, WINDOW_PLACES } from '../../../shared/window-places'
import { asManyAsFit } from './as-many-as-fit'
import { conversationTitle, type ListedConversation } from './conversation-list'
import { isWorking } from './who-is-idle'

/** Whatever stands for a card or a conversation carries its id in one of these. */
const ID = ['data-request-id', 'data-session-id', 'data-conversation'] as const
const ROWS = ID.map((name) => `[${name}]`).join(',')
/** Enough of a row to tell it from the others. */
const A_ROW = 160

/** How much of it can be seen: what a list has scrolled away, or cuts off, is not on the screen. */
function isInSight(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
  // The side panel stands over a column that takes no press.
  if (element.closest('[inert]')) return false
  const own = element.getBoundingClientRect()
  let { top, bottom, left, right } = own
  const cutTo = (box: { top: number; bottom: number; left: number; right: number }): void => {
    top = Math.max(top, box.top)
    bottom = Math.min(bottom, box.bottom)
    left = Math.max(left, box.left)
    right = Math.min(right, box.right)
  }
  cutTo({ top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth })
  for (let around = element.parentElement; around !== null; around = around.parentElement)
    if (getComputedStyle(around).overflowY !== 'visible') cutTo(around.getBoundingClientRect())
  return bottom - top > Math.min(12, own.height / 2) && right - left > Math.min(12, own.width / 2)
}

/** A graph's cards line by line, as they stand; the page holds them in another order. */
function asTheyStand(rows: readonly HTMLElement[]): HTMLElement[] {
  const cards = rows
    .flatMap((row) => {
      const card = row.closest('.vue-flow__node')
      return card === null ? [] : [{ row, box: card.getBoundingClientRect(), line: 0 }]
    })
    .sort((one, other) => one.box.top - other.box.top)
  let first = cards[0]
  for (const card of cards) {
    const begins = card.box.top > first!.box.top + first!.box.height / 2
    card.line = first!.line + (begins ? 1 : 0)
    if (begins) first = card
  }
  cards.sort((one, other) => one.line - other.line || one.box.left - other.box.left)
  return [
    ...cards.map(({ row }) => row),
    ...rows.filter((row) => row.closest('.vue-flow__node') === null),
  ]
}

function saysOf(row: HTMLElement): string {
  const words = row.innerText.replace(/\s+/g, ' ').trim() || (row.ariaLabel ?? '')
  return words.length > A_ROW ? `${words.slice(0, A_ROW)}…` : words
}

/** The rows in sight, numbered from the top, each with the id the assistant's tools take. */
function rowsIn(place: Element | null): string[] {
  const seen = new Set<string>()
  const rows = [...(place?.querySelectorAll<HTMLElement>(ROWS) ?? [])].filter(
    (row) => !row.matches('.conversation-pane') && isInSight(row),
  )
  return asTheyStand(rows).flatMap((row) => {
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
  return asManyAsFit([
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
  ])
}

/** What the window shows. An archived conversation is read over the page it was opened from. */
interface Shown {
  readonly place: string | null
  readonly conversation: string | null
  readonly archived: { readonly sessionId: string; readonly title: string } | null
  readonly listed: readonly ListedConversation[]
}

function pageCalled({ place, conversation, archived, listed }: Shown): string {
  if (archived !== null)
    return `the archived conversation “${archived.title}” (conversation ${archived.sessionId})`
  if (conversation !== null) {
    const row = listed.find((one) => one.sessionId === conversation)
    const title = row ? conversationTitle(row.label, row.named) : 'a conversation'
    return `the conversation “${title}” (conversation ${conversation})`
  }
  return place !== null && isWindowPlace(place) ? WINDOW_PLACES[place].name : 'a saved conversation'
}

/** The same, with the page and who is at work called as the window calls them. */
export const whatThePersonSees = (shown: Shown): string =>
  whatIsOnScreen(
    pageCalled(shown),
    shown.listed
      .filter((row) => isWorking(row.state))
      .map((row) => ({
        name: conversationTitle(row.label, row.named),
        sessionId: row.sessionId,
      })),
  )
