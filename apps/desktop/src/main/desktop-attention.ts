import {
  desktopAttentionKey,
  type DesktopAttentionItem,
  type DesktopAttentionTarget,
} from '../shared/desktop-attention'
const QUIET_PERIOD_MS = 5 * 60_000

interface Effects {
  canNotify(): boolean
  describe(target: DesktopAttentionTarget): DesktopAttentionItem
  claim?(target: DesktopAttentionTarget): boolean
  show(title: string, body: string, click: () => void, closed: () => void): () => void
  open(targets: readonly DesktopAttentionTarget[]): void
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

  focused(): void {
    this.pending.clear()
    this.lastShow = -Infinity
  }

  clear(): void {
    this.focused()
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

    let arrived = false
    for (const key of current) {
      if (old.has(key)) continue
      this.pending.add(key)
      arrived = true
    }
    if (!arrived || this.now() - this.lastShow < QUIET_PERIOD_MS) return

    try {
      const accepted = this.standing(this.pending).filter(
        (target) => this.effects.claim?.(target) ?? true,
      )
      this.pending.clear()
      const [first, ...rest] = accepted
      if (first === undefined) return
      this.dismiss()
      this.show(first, rest)
    } catch {
      console.warn('Could not show a desktop notification.')
    }
  }

  private show(first: DesktopAttentionTarget, rest: readonly DesktopAttentionTarget[]): void {
    const announced = [first, ...rest]
    const keys = new Set(announced.map(desktopAttentionKey))
    const single = rest.length === 0 ? this.effects.describe(first) : null
    this.lastShow = this.now()
    const close = this.effects.show(
      single?.title ?? 'BroCrew',
      single === null ? `${announced.length} items need you.` : words(single),
      () => {
        if (this.notice?.keys === keys) this.clear()
        // The window opens even when the notification was dismissed as the item settled.
        this.effects.open(announced)
      },
      () => {
        if (this.notice?.keys !== keys) return
        this.notice = null
        this.lastShow = -Infinity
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
