import type { RuntimeHostDeps } from '../host-dependencies'
import type {
  Exchange,
  TranscriptAsked,
  TranscriptAuthor,
  TranscriptTurn,
} from '../../../shared/last-exchange'
import { resolveConversationAddress } from '../../../shared/conversation-address'
import type { SessionSlot } from './session-slot'

/** What TranscriptReads reaches in RuntimeHost, each read only when called. */
interface TranscriptReadsHost {
  slots(): Map<string, SessionSlot>
  now(): number
  whatToCallTheConversation(conversation: string): string
}

type TranscriptReadsDeps = Pick<RuntimeHostDeps, 'store'>

/** Reading one known conversation's transcript. */
export class TranscriptReads {
  constructor(
    private readonly readDeps: () => TranscriptReadsDeps,
    private readonly host: TranscriptReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): TranscriptReadsDeps {
    return this.readDeps()
  }

  /** Read any known conversation's transcript, including an empty one. */
  readTranscript(
    target: string,
    read: TranscriptAsked,
  ):
    | {
        readonly ok: false
        readonly refusal: 'no-such-agent' | 'no-piece-by-that-name'
        readonly field?: 'from' | 'about'
      }
    | {
        readonly ok: true
        readonly name: string
        readonly lastExchange: Exchange
        readonly turns: readonly TranscriptTurn[]
        readonly older: boolean
        readonly matched: number
        readonly readAt: number
      } {
    if (!this.mayReadTheTranscriptOf(target)) {
      return { ok: false, refusal: 'no-such-agent' }
    }
    let from: TranscriptAuthor | undefined
    if (read.from === 'a-person' || read.from === 'this-app') from = { is: read.from }
    else if (read.from !== undefined) {
      const conversation = resolveConversationAddress(read.from, this.deps.store)
      if (!this.mayReadTheTranscriptOf(conversation)) {
        return { ok: false, refusal: 'no-such-agent', field: 'from' }
      }
      from = { is: 'a-conversation', conversation }
    }
    let about: string | undefined
    if (read.about !== undefined) {
      const piece = this.deps.store.workByLabel(read.about)
      if (piece === null) return { ok: false, refusal: 'no-piece-by-that-name', field: 'about' }
      about = piece.piece
    }
    return {
      ok: true,
      name: this.host.whatToCallTheConversation(target),
      lastExchange: this.deps.store.lastExchange(target),
      readAt: this.host.now(),
      ...this.deps.store.transcript(target, {
        back: read.back,
        search: read.search,
        ...(from === undefined ? {} : { from }),
        ...(read.since === undefined ? {} : { since: read.since }),
        ...(read.until === undefined ? {} : { until: read.until }),
        ...(read.before === undefined ? {} : { before: read.before }),
        ...(about === undefined ? {} : { about }),
        ...(read.kind === undefined ? {} : { kind: read.kind }),
      }),
    }
  }

  mayReadTheTranscriptOf(target: string): boolean {
    return this.host.slots().has(target) || this.deps.store.recordedOne(target) !== null
  }
}
