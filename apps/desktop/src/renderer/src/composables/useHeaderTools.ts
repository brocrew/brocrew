import { computed } from 'vue'
import { inventoryAsOf, inventorySummary, readInventory } from '../lib/tool-inventory'
import type { SessionHeaderProps } from '../lib/session-header-props'

/** The header's tools button: its read, count and hover (moved out of `SessionHeader.vue` unchanged). */
export function useHeaderTools(props: Readonly<Pick<SessionHeaderProps, 'session' | 'tools'>>) {
  /**
   * 🔴 **The tools read, for the button's tooltip and its count** (358).
   *
   * ⛔ **The SAME function the sheet uses**, not a second summary written for a header. `169` §1: one
   * rule spelled in two places drifts, and here a drift would be a button promising a number the
   * sheet behind it does not show.
   *
   * ⚠️ `null` where there is no session or no registry — the button is not rendered then.
   */
  const toolsRead = computed(() =>
    props.session && props.tools ? readInventory(props.tools) : null,
  )

  /**
   * The count on the button — BroBot's own tools, and nothing else.
   *
   * ⛔ **Not the published total.** 37 is what a Claude child publishes and 32 of them are the
   * provider's own built-ins; a `37` on this button would answer a question nobody asked and bury the
   * five that this app put there. The built-ins are counted inside the sheet, where there is room to
   * say which is which.
   *
   * ⚠️ **Absent, never `0`, when nothing has been reported** — the `changes` tab's rule (092 §2),
   * because a `0` here would say this conversation has no tools while the registry is still `null`.
   */
  const toolCount = computed(() => toolsRead.value?.own?.tools.length ?? null)

  /**
   * 🔴 **The badge's hover, and it says WHEN as well as how many** (444 relay 1).
   *
   * ⛔ **A count with no moment is a count a person cannot read.** A conversation started before
   * `441` showed 15 and a new one showed 16; both were true, and this bar was one of the places that
   * would not say of what instant. ⚑ **The number in the chip stays bare** — a timestamp in a 20px
   * badge is not readable — and the moment goes here, which is where every other read-only fact
   * about the conversation already lives.
   *
   * ⚠️ **Composed by `inventoryAsOf`, not spelled here.** {@link inventorySummary}'s own docblock is
   * the rule: one fact spelled in two places drifts, and the workbench draws the same moment.
   */
  const toolsTitle = computed(() => {
    const read = toolsRead.value
    if (read === null) return ''
    const asOf = inventoryAsOf(read)
    const head = `The tools this conversation has — ${inventorySummary(read)}`
    return asOf === null ? head : `${head} · ${asOf}`
  })

  return { toolCount, toolsTitle }
}
