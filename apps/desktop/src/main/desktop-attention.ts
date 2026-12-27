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

interface StandingNotice {
  readonly keys: ReadonlySet<string>
  readonly close: () => void
}

/** One standing notification. Its click always belongs to the items it announced. */
export class DesktopAttention {
  private requests: readonly DesktopAttentionTarget[] | null = null
  private reminders: readonly DesktopAttentionTarget[] = []
  private readonly pending = new Set<string>()
  private notice: StandingNotice | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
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
    this.pending.clear()
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    this.dismiss()
  }

  private standing(keys: ReadonlySet<string>): DesktopAttentionTarget[] {
    return [...(this.requests ?? []), ...this.reminders].filter((item) =>
      keys.has(desktopAttentionKey(item)),
    )
  }

  private changed(
    previous: readonly DesktopAttentionTarget[],
    next: readonly DesktopAttentionTarget[],
  ) {
    const old = new Set(previous.map(desktopAttentionKey))
    const current = new Set(next.map(desktopAttentionKey))
    for (const key of old) if (!current.has(key)) this.pending.delete(key)
    if (this.notice !== null && this.standing(this.notice.keys).length === 0) this.dismiss()
    if (!this.effects.canNotify()) return

    for (const key of current) if (!old.has(key)) this.pending.add(key)
    this.showWhenDue()
  }

  private showWhenDue(): void {
    if (this.pending.size === 0 || this.retry !== null) return
    if (!this.effects.canNotify()) {
      this.pending.clear()
      return
    }
    const remaining = ATTENTION_SIGNAL_INTERVAL_MS - (this.now() - this.lastShow)
    if (remaining > 0) {
      this.retry = setTimeout(() => {
        this.retry = null
        this.showWhenDue()
      }, remaining)
      this.retry.unref?.()
      return
    }

    const keys = new Set([...(this.notice?.keys ?? []), ...this.pending])
    const [first, ...rest] = this.standing(keys)
    this.pending.clear()
    if (first === undefined) return
    try {
      this.show(keys, first, rest.length)
    } catch {
      console.warn('Could not show a desktop notification.')
    }
  }

  private show(keys: ReadonlySet<string>, first: DesktopAttentionTarget, others: number): void {
    this.dismiss()
    const single = others === 0 ? this.effects.describe(first) : null
    this.lastShow = this.now()
    const close = this.effects.show(
      single?.title ?? 'BroCrew',
      single === null ? `${others + 1} items need you.` : words(single),
      () => {
        if (this.notice?.keys !== keys) return
        const target = this.standing(keys)[0]
        this.dismiss()
        if (target !== undefined) this.effects.open(target)
      },
    )
    this.notice = { keys, close }
  }

  private dismiss(): void {
    const notice = this.notice
    this.notice = null
    notice?.close()
  }
}
