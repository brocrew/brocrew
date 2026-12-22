import type { SpawnRefusal } from '../spawn-refusals'
import type { ToolRefusal } from '../../../shared/refusals'
import type {
  ProfileReport,
  RulesOnARecord,
  ConversationOnARecord,
  PieceOnARecord,
} from '../agent-records'
import type { MadeByItsProfile, EndedPieceDetail } from '../work-records'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { OwnInstructionsVersion } from '../../../shared/own-instructions'
import type { Told, NewBriefDelivery } from '../message-records'
import type { SendOverflow } from '../send-overflow'
import type { TaskOutcome } from '../../../shared/task-contracts'
import type { ResourceRefusal } from '../../resources/resources'
import type { ResourceRole } from '../../../shared/documents'

/** Exactly one field names what ends the wait. */
export interface WaitOnAsked {
  /** A piece label or id, or an agent question id. */
  readonly agent?: string
  /** The id of a question or to-do waiting on the person. */
  readonly person?: string
  /** The time at which the wait ends. */
  readonly time?: string
  /** A scheduled job or background task id. */
  readonly event?: string
}

export type TakeBackOutcome =
  | ({
      readonly ok: true
      readonly piece: string

      readonly label: string

      readonly owner: string

      readonly tookBackTheMessage: boolean

      readonly briefNeverDelivered?: true

      /** Questions that actually ended with this take-back; zero is an ordinary result. */
      readonly endedQuestions: number

      /** Only a service's active piece can request a stop, while an agent may stop its turn. */
      readonly askedItsTurnToStop: boolean

      /** A service held it; after withdrawal its turn is no longer the caller's to stop. */
      readonly atAService: boolean
    } & Told)
  | { readonly ok: false; readonly refused: TakeBackRefused }

export type TakeBackRefused =
  | { readonly rail: Extract<ToolRefusal, 'no-piece-by-that-name'> }
  | {
      readonly rail: Extract<ToolRefusal, 'that-is-your-own-work'>
      readonly label: string
    }
  | {
      readonly rail: Extract<ToolRefusal, 'that-piece-was-already-answered'>
      readonly ended: EndedPieceDetail
      readonly readAt: number
      readonly outcome: TaskOutcome | null
      readonly resources: readonly string[]
    }
  | {
      readonly rail: Extract<
        ToolRefusal,
        'that-piece-was-already-taken-back' | 'that-piece-was-already-closed'
      >
      readonly ended: EndedPieceDetail
      readonly readAt: number
    }
  | {
      readonly rail: Extract<ToolRefusal, 'that-work-is-being-sent'>
      readonly label: string
    }
  | {
      readonly rail: Extract<ToolRefusal, 'that-conversation-has-not-started'>
      readonly label: string
    }

export type AgentRecordReading =
  | { readonly is: 'no-agent-by-that-name' }
  | { readonly is: 'a-record'; readonly record: AgentRecord }

/** One bounded record; omitted items and failed reads are counted separately. */
export interface AgentRecord {
  readonly agent: ProfileReport
  readonly rules: RulesOnARecord

  readonly conversations: readonly ConversationOnARecord[]

  /** Conversations omitted from this bounded record. */
  readonly conversationsNotListed: number

  readonly pieces: readonly PieceOnARecord[]

  /** Newest pieces whose ledgers could not be read, separate from older pieces not listed. */
  readonly piecesUnread: number

  /** Older pieces omitted from this bounded record. */
  readonly piecesNotListed: number

  readonly files: (MadeByItsProfile & { readonly is: 'listed' })['made']

  /** Files omitted from this bounded record. */
  readonly filesNotListed: number

  /** Individual rows that could not be read. */
  readonly rowsUnread: number

  readonly ledgersSkipped?: number

  readonly readAt: number
}

/** What update_work asks of a piece, as its tool adapter reads it. */
export interface UpdateWorkInput {
  readonly piece: string | null
  readonly title: string | null
  readonly status: string | null
  /**
   * What the status line marks the piece as waiting on, as the caller named it ({@link
   * WaitOnAsked}) — `null`: no wait.
   */
  readonly on: WaitOnAsked | null
  /** A new brief, kept verbatim as said — `null`: none. */
  readonly brief: string | null
  readonly definitionOfDone?: string | null
  readonly close: boolean
  /** Files to keep, as spelled — relative to the caller's own folder. `[]`: none. */
  readonly resources: readonly string[]
}

export type UpdateWorkOutcome =
  | ({
      readonly ok: true
      readonly piece: string
      readonly label: string

      readonly owner: string

      /** Title actually set by this call, or null. */
      readonly title: string | null

      /** Status actually set by this call, or null. */
      readonly status: string | null

      readonly rebriefed: boolean
      readonly definitionOfDone?: string | null

      readonly kept: readonly {
        readonly resource: string
        readonly name: string
        readonly role: ResourceRole
      }[]

      /** Fields longer than the inline limit; each one's whole text is a kept input. */
      readonly overflow?: readonly SendOverflow[]

      /** Actual close facts, or null when this call did not close the piece. */
      readonly closed: {
        readonly tookBackTheMessage: boolean
        readonly endedQuestions: number
      } | null

      /** Whether closing a service's active piece actually requested its turn to stop. */
      readonly askedItsTurnToStop: boolean

      /** A service holds it; after a close its turn is no longer the caller's to stop. */
      readonly atAService: boolean
    } & (Told<NewBriefDelivery> | { readonly delivery: null }))
  | {
      readonly ok: false
      readonly rail: Exclude<ToolRefusal, 'that-piece-has-ended'>
      readonly detail: Readonly<Record<string, unknown>>
    }
  | {
      readonly ok: false
      readonly rail: 'that-piece-has-ended'
      readonly detail: EndedPieceDetail

      readonly readAt: number
    }
  | { readonly ok: false; readonly resourceRefusal: ResourceRefusal }

export type TakeOnWorkOutcome =
  | {
      readonly ok: true
      readonly piece: string
      readonly label: string
      readonly title: string

      readonly root: string
      readonly notice: 'sent' | 'held' | 'not-delivered' | null
      readonly queued: boolean
      /** Fields longer than the inline limit; each one's whole text is a kept input. */
      readonly overflow?: readonly SendOverflow[]
    }
  | { readonly ok: false; readonly resourceRefusal: ResourceRefusal }
  | {
      readonly ok: false
      readonly rail: Extract<
        ToolRefusal,
        'malformed-request' | 'no-work-of-your-own' | 'work-record-unavailable'
      >
      readonly detail: Readonly<Record<string, unknown>>
    }

export type CreateAgentOutcome =
  | {
      readonly ok: true
      readonly identity: AgentIdentity
      readonly rules: OwnInstructionsVersion | null
      readonly serviceConversation?: string
    }
  | { readonly ok: false; readonly refusal: SpawnRefusal }
  | {
      readonly ok: false
      readonly rail: ToolRefusal
      readonly detail: Readonly<Record<string, unknown>>
    }

/** An agent's request to change another agent's standing rules, as it asked. */
export interface RulesProposal {
  readonly about: string
  readonly text: string
  readonly why: string
  readonly relaying: boolean
  readonly expectedVersion?: number
}

/** The instruction request actually written, or the refusal that prevented it. */
export type ProposeRulesOutcome =
  | { readonly ok: true; readonly wrote: 'a-request'; readonly askId: string }
  | {
      readonly ok: false
      readonly rail: ToolRefusal
      readonly detail: Readonly<Record<string, unknown>>
    }

export type AgentOwnNotesOutcome<T> =
  | { readonly ok: true; readonly result: T }
  | {
      readonly ok: false
      readonly rail: ToolRefusal
      readonly detail: Readonly<Record<string, unknown>>
    }

export type AgentRulesOutcome<T> =
  | { readonly ok: true; readonly result: T }
  | {
      readonly ok: false
      readonly rail: ToolRefusal
      readonly detail: Readonly<Record<string, unknown>>
    }

/** The server request actually put before the person, or its refusal. */
export type McpServerRequestOutcome =
  | { readonly ok: true; readonly requestId: string }
  | {
      readonly ok: false
      readonly rail: ToolRefusal
      readonly detail: Readonly<Record<string, unknown>>
    }

/** Checked words of a server request, with its optional piece. */
export interface McpServerAsked {
  readonly name: string
  readonly url: string
  readonly reaches: string
  readonly piece: string | null
}
