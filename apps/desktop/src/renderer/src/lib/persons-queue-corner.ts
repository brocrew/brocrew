import type { PersonsQueueView } from './persons-queue-view'
import type { InstructionAsksView, McpServerRequestsView } from './persons-queue-beside'
import type { ListRead, TodoRow } from './work-waits'

/**
 * ⚑ **D-017 · R19 · what the overlay's corner copy says at its head** — see {@link cornerHead}.
 */
export interface CornerHead {
  readonly heading: string
  /**
   * ⛔ **Everything the corner lists: the queue's rows and what is drawn beside them**, so the
   * corner counts what *Waiting on you* draws. ⚠️ Never drawn at zero —
   * {@link PersonsQueueView.count}'s rule.
   */
  readonly count: number
}

/**
 * 🔴 **D-017 · R19 · the corner's head — the queue's heading, widened by what is drawn beside it**:
 * the asks, the server requests and the to-dos.
 *
 * ⛔ **Without either it is {@link PersonsQueueView.heading}, word for word** — with one exception,
 * and it is `434`'s rule: over nothing, the all-clear *"Nothing is waiting on you"* may not stand
 * while the look for either has not answered whole, so that list's own hole is said instead.
 *
 * With more than one kind waiting, the head is the page's own title, *Waiting on you*, and the
 * count beside it says how many: a sentence naming every kind wrapped to eight lines in the narrow
 * corner before any item showed. ⚠️ `null` where there is nothing the head may say: no queue look
 * has landed and neither list has anything to add — a heading over lists nobody has read is the
 * false all-clear.
 */
export function cornerHead(
  view: PersonsQueueView | null,
  asks: InstructionAsksView | null,
  servers: McpServerRequestsView | null = null,
  todos: ListRead<TodoRow> | null = null,
): CornerHead | null {
  const asked = asks?.rows.length ?? 0
  const requested = servers?.rows.length ?? 0
  const todo = todos?.rows.length ?? 0
  const count = (view?.count ?? 0) + asked + requested + todo
  const asksHole =
    asks === null
      ? null
      : asks.partial
        ? 'One list could not be read'
        : asks.stale
          ? 'One list has stopped answering'
          : null
  // The requests' two holes, in the asks' words for them.
  const serversHole =
    servers === null
      ? null
      : servers.partial
        ? 'One list could not be read'
        : servers.stale
          ? 'One list has stopped answering'
          : null
  const todosHole = todos?.unread === true ? 'One list could not be read' : null
  const besideHole = asksHole ?? serversHole ?? todosHole
  if (asked + requested + todo === 0) {
    if (view === null) return besideHole === null ? null : { heading: besideHole, count }
    const allClear = view.count === 0 && !view.mayBeShort
    return { heading: allClear && besideHole !== null ? besideHole : view.heading, count }
  }
  if (count === 1) {
    return {
      heading:
        asked === 1
          ? "An ask to set an agent's rules is waiting on you"
          : requested === 1
            ? 'A request to add an MCP server is waiting on you'
            : 'An agent asked you to do something',
      count,
    }
  }
  return { heading: 'Waiting on you', count }
}
