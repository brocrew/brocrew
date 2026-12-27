import {
  desktopAttentionKey,
  type DesktopAttentionItem,
  type DesktopAttentionTarget,
} from '../shared/desktop-attention'
import { ATTENTION_SIGNAL_INTERVAL_MS } from './attention-signals'

interface Effects {
  canNotify(): boolean
  describe(target: DesktopAttentionTarget): DesktopAttentionItem
  show(title: string, body: string, click: () => void): () => void
  open(target: DesktopAttentionTarget): void
}

function words(item: DesktopAttentionItem): string {
  switch (item.kind) {
    case 'question':
      return `${item.agent} has a question.`
    case 'todo':
      return `${item.agent} has a to-do for you.`
    case 'reminder':
      return 'A reminder is due.'
    default:
      return `${item.agent} needs an approval.`
  }
}

/** One standing notification, with only still-open destinations eligible on click. */
export class DesktopAttention {
  private requests: readonly DesktopAttentionTarget[] | null = null
  private reminders: readonly DesktopAttentionTarget[] = []
  private readonly arrivals = new Set<string>()
  private closeNotice: (() => void) | null = null
  private lastShow = -Infinity

  constructor(
    private readonly effects: Effects,
    private readonly now: () => number = () => performance.now(),
  ) {}

  updateRequests(items: readonly DesktopAttentionTarget[]): void {
    const previous = this.requests
    this.requests = items
    this.changed(previous ?? items, items)
  }

  updateReminders(items: readonly DesktopAttentionTarget[]): void {
    const previous = this.reminders
    this.reminders = items
    this.changed(previous, items)
  }

  clear(): void {
    this.arrivals.clear()
    this.dismiss()
  }

  private standing(): DesktopAttentionTarget[] {
    return [...(this.requests ?? []), ...this.reminders].filter((item) =>
      this.arrivals.has(desktopAttentionKey(item)),
    )
  }

  private changed(
    previous: readonly DesktopAttentionTarget[],
    next: readonly DesktopAttentionTarget[],
  ) {
    const old = new Set(previous.map(desktopAttentionKey))
    const standing = new Set(next.map(desktopAttentionKey))
    for (const key of old) if (!standing.has(key)) this.arrivals.delete(key)
    if (this.arrivals.size === 0) this.dismiss()
    if (!this.effects.canNotify()) return

    const fresh = next.filter((item) => !old.has(desktopAttentionKey(item)))
    if (fresh.length === 0) return
    for (const item of fresh) this.arrivals.add(desktopAttentionKey(item))
    if (this.closeNotice !== null && this.now() - this.lastShow < ATTENTION_SIGNAL_INTERVAL_MS)
      return

    this.dismiss()
    const [first, ...rest] = this.standing()
    if (first === undefined) return
    this.lastShow = this.now()
    const single = rest.length === 0 ? this.effects.describe(first) : null
    const close = this.effects.show(
      single?.title ?? 'BroCrew',
      single === null ? `${rest.length + 1} items need you.` : words(single),
      () => {
        if (this.closeNotice !== close) return
        const target = this.standing()[0]
        this.clear()
        if (target !== undefined) this.effects.open(target)
      },
    )
    this.closeNotice = close
  }

  private dismiss(): void {
    const close = this.closeNotice
    this.closeNotice = null
    close?.()
  }
}
