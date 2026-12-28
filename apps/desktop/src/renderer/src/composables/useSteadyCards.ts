import { computed, ref, shallowReactive, shallowRef, watch, type Ref } from 'vue'

/**
 * A list of cards that shows a few, those that come first, until the person asks for everyone, and
 * whose cards stay where they are while something holds it: the pointer or the keyboard on the
 * list, or a card that asks something. A card shown then keeps its place for as long as it is in
 * the list, and another only joins behind the last, so none goes from under a press.
 */
export function useSteadyCards<Card extends { readonly conversation: string }>(options: {
  readonly few: number
  readonly everyone: Ref<boolean>
  /** Every card in the list, in its order. */
  readonly all: () => readonly Card[]
  /** The same cards, those that matter first. */
  readonly first: () => readonly Card[]
  /** The person's own choice, or another list: the cards move at once. */
  readonly anew: () => readonly unknown[]
}) {
  const holders = shallowReactive(new Set<string>())
  const folded = ref(false)
  const shown = shallowRef<readonly string[]>([])
  const byId = computed(() => new Map(options.all().map((card) => [card.conversation, card])))
  const cards = computed(() => shown.value.flatMap((id) => byId.value.get(id) ?? []))
  watch(options.anew, () => holders.clear())
  watch(
    [options.all, options.first, options.everyone, () => holders.size],
    () => {
      const kept = holders.size > 0 ? cards.value : []
      const { everyone, few } = options
      if (kept.length === 0) folded.value = options.all().length > few && !everyone.value
      const next = folded.value ? options.first() : options.all()
      const ids = [...new Set([...kept, ...next])].map((card) => card.conversation)
      shown.value = folded.value ? ids.slice(0, few) : ids
      // Nothing ever leaves a list or a card that is gone, so what it held is let go here.
      if (shown.value.length === 0) holders.clear()
      for (const by of holders)
        if (by !== 'pointer' && by !== 'focus' && !shown.value.includes(by)) holders.delete(by)
    },
    { immediate: true },
  )

  /** Something begins or stops holding the list: `pointer`, `focus`, or a card by its id. */
  function hold(by: string, on: boolean): void {
    if (on) holders.add(by)
    else holders.delete(by)
  }
  function focusLeaves({ currentTarget, relatedTarget }: FocusEvent): void {
    const list = currentTarget as HTMLElement
    hold('focus', relatedTarget instanceof Node && list.contains(relatedTarget))
  }
  return { cards, folded, hold, focusLeaves }
}
