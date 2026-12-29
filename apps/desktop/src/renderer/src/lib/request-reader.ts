import type { GivenSkill, GivenTool } from '../../../shared/what-this-agent-was-given'
import type { InputMessage } from './agent-inputs'

/** One piece of a row's body, in the order it was sent. */
export type Piece =
  | { readonly kind: 'text'; readonly text: string }
  /** Where this app's text sits inside the provider's. */
  | { readonly kind: 'join'; readonly text: string }
  | { readonly kind: 'boundary'; readonly text: string }
  /** Who wrote the text that follows, and where it came from, when it differs from its row's. */
  | { readonly kind: 'label'; readonly author: string; readonly trust: string }
  | { readonly kind: 'missing'; readonly text: string }
  | { readonly kind: 'notice'; readonly text: string; readonly cy: string }
  | { readonly kind: 'tools'; readonly tools: readonly { name: string; text: string }[] }
  /** Some or all of this app's tools, each with its arguments, and how the provider hands them over. */
  | {
      readonly kind: 'brobot-tools'
      readonly tools: readonly GivenTool[]
      readonly says: string | null
    }
  /** The tools' namespace line, as the provider was handed it. */
  | { readonly kind: 'namespace'; readonly text: string }
  /** What of a provider part differs from one agent to another. */
  | { readonly kind: 'varies'; readonly text: string }
  | { readonly kind: 'servers' }
  /** The skills the agent has, as its provider listed them. */
  | {
      readonly kind: 'skills'
      readonly heading?: string
      readonly author?: string
      readonly listedBy: string
      readonly skills: readonly GivenSkill[]
      /** How many the provider listed that are not shown. */
      readonly dropped: number
      /** Why there is no skill to show, where there is none. */
      readonly none: string | null
    }
  | {
      readonly kind: 'section'
      readonly heading: string
      readonly how: string
      readonly author: string | null
      readonly text: string
    }
  | { readonly kind: 'message'; readonly message: InputMessage }
  /** A whole text kept beside its pieces, folded. */
  | { readonly kind: 'whole'; readonly title: string; readonly text: string }

export interface ReaderRow {
  readonly kind: 'row'
  readonly key: string
  /** `1.4`, or `—` for a part that is not sent unless the agent asks for it. */
  readonly index: string
  readonly title: string
  readonly author: string | null
  readonly trust: string
  readonly pieces: readonly Piece[]
  readonly open: boolean
}

/** A line between rows: where this app's text joins, or where a part of the request ends. */
interface ReaderMark {
  readonly kind: 'join' | 'boundary'
  readonly key: string
  readonly text: string
}

type ReaderItem = ReaderRow | ReaderMark

export interface ReaderTab {
  readonly key: string
  readonly number: number
  readonly label: string
  readonly intro: string
  /** Whether the stored-copy notice belongs at its head. */
  readonly copyNotice: boolean
  readonly items: readonly ReaderItem[]
  readonly foot: readonly string[]
}

/** The parts of a request, numbered within their tab in the order they are added. */
export class Stream {
  readonly items: ReaderItem[] = []
  private count = 0
  private readonly tab: number
  constructor(tab: number) {
    this.tab = tab
  }
  row(row: Omit<ReaderRow, 'kind' | 'index'>, sent = true): void {
    const index = sent ? `${String(this.tab)}.${String((this.count += 1))}` : '—'
    this.items.push({ kind: 'row', index, ...row })
  }
  mark(kind: 'join' | 'boundary', text: string): void {
    this.items.push({ kind, key: `${kind}:${String(this.items.length)}`, text })
  }
}
