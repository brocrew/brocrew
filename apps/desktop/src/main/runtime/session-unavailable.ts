import { dirname } from 'node:path'
import type { Provider } from '@brobot2/shared'
import { A_PROVIDER_FOLDER, PROVIDER_NAME } from '../../shared/runtime-ipc'
import type { CannotRun } from '../../shared/tool-outcome'

/**
 * Why a conversation could not be opened, kept apart from `message` (ids, for the log).
 * describeUnavailable turns the reason into the sentence a person reads, with no id.
 */
export const UNAVAILABLE_REASONS = [
  /** The host holds it, live, for the surface that is asking. */
  'already-open',
  /** The host holds it, live, for a different surface. */
  'already-open-elsewhere',
  /**
   * A different surface holds it and this one asked to drive it (send, answer, close).
   * Separate from `already-open-elsewhere`, whose sentence is about opening.
   */
  'not-yours',
  /**
   * The app runs it and no surface holds it (owner null). Separate from `already-open-elsewhere`
   * and `not-yours`, whose sentences point at a window that does not exist.
   */
  'held-by-nobody',
  /**
   * The caller may drive this conversation, but answering a permission request is for a person.
   * Separate from `not-yours`, whose "another window" sentence would be false here.
   */
  'a-person-must-answer',
  /**
   * Another host in this process runs it (`workRunningElsewhere`).
   * Reservations are per host, so this host's slot map cannot see it.
   */
  'run-by-another-host',
  /** Reserved, but its provider has not arrived. */
  'still-opening',
  /** Its provider made no launch progress within the idle limit, so the launch was given up. */
  'took-too-long',
  /** The launch was aborted on purpose (its abort signal) while the app was not shutting down. */
  'cancelled',
  /** Its slot or its session is still closing. */
  'still-closing',
  /** The slot is gone but its process was never confirmed stopped. */
  'not-confirmed-stopped',
  /** Admission is closed — the app is quitting. */
  'shutting-down',
  /** Closed while it was opening, so the arriving provider was handed straight back. */
  'lost-its-place',
  /**
   * The machine ran short (EMFILE, ENFILE, EAGAIN or ENOMEM) while it started.
   * The errno stays as `cause` for callers that classify it.
   */
  'machine-ran-short',
  /**
   * A folder it needs could not be made or written, and a person has to fix it.
   * The errno stays as `cause`.
   */
  'its-folder-could-not-be-made',
  /**
   * A reopen's spawn failed with ENOENT and the row's folder is gone.
   * Separate from `its-folder-could-not-be-made`: nothing failed to be made.
   */
  'its-folder-is-gone',
  /** Its provider answered the start with a refusal; its words go in `providerSaid`. */
  'its-provider-refused-it',
  /** Its provider did not start in a way the adapter accepts. The diagnostic is not shown. */
  'its-provider-could-not-be-started',
  /**
   * No model or effort could be named for it and its provider gave no default.
   * Refused rather than run on an unnamed default; see `listUnread`.
   */
  'nothing-names-a-model',
  /**
   * The asking surface was released while its request was waiting.
   * Separate from `cancelled`; it stops a provider starting for a page that is gone.
   */
  'surface-gone',
  /** No recorded row for this id. */
  'not-recorded',
  /**
   * BroCrew has the row, but resume has nothing to attach to.
   * The sentence is the row's own reason, so it reads the same as the list.
   */
  'cannot-be-reopened',
  /**
   * Its provider never named this conversation, and a delivery can start it.
   * Same row sentence as `cannot-be-reopened`.
   */
  'never-started',
  /** Its provider no longer has its session. Nothing is started in its place. */
  'its-session-is-gone',
  /**
   * The claim or the hand-back found nothing running.
   * Separate from `not-recorded`, because the conversation may be fully recorded.
   */
  'not-running',
  /**
   * The caller holds this conversation and started it, so there is no one to hand it back to.
   * Separate from `not-yours`.
   */
  'started-here',
  /** Adopted from the user's own provider home, which this app only reads. */
  'read-only',
  /**
   * A sub-agent conversation that another agent drove, so there is no input end to reopen.
   * Separate from `read-only`, whose sentence names the provider's folder.
   */
  'no-input-end',
  /**
   * Restored from a bundle: held here, never run by a provider on this machine.
   * Separate from `read-only`, whose folder sentence would be false.
   */
  'restored-elsewhere',
] as const

/** Derived from the list so a test walking UNAVAILABLE_REASONS covers every reason. */
export type Unavailable = (typeof UNAVAILABLE_REASONS)[number]

/** `message` is the diagnostic for the log. A person reads describeUnavailable's sentence. */
export class SessionUnavailable extends Error {
  constructor(
    readonly unavailable: Unavailable,
    message: string,
    /** Facts the sentence needs, kept apart from `message` so the UI never parses a log line. */
    readonly context: UnavailableContext = {},
    /**
     * The original failure, for callers that classify by type or errno.
     * describeUnavailable never reads it; what it needs is copied into `context`.
     */
    options?: { readonly cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'SessionUnavailable'
  }
}

/**
 * Not a SessionUnavailable: a launch in flight that ends without anyone acting.
 * `closing` is read at the throw because a reservation being closed also has no session.
 * No `name`: readableError would show a custom name on screen.
 */
export class SessionStillStarting extends Error {
  constructor(
    message: string,
    /** The reservation is being closed, so it will never start. */
    readonly closing: boolean,
  ) {
    super(message)
  }
}

/**
 * Its own type, so `message_agent` can tell a failed start from other delivery errors.
 * `cause` is the start's failure. Lives here so tool-families can use `instanceof`.
 */
export class AStartThatDidNotHappen extends Error {
  constructor(override readonly cause: unknown) {
    super(
      `a conversation this app was not running was not started: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/**
 * Its own type, so `give_work` tells a failed delivery from a failed start.
 * `cause` is what the delivery threw; `to` is the target.
 */
export class ABriefThatDidNotArrive extends Error {
  constructor(
    readonly to: string,
    override readonly cause: unknown,
  ) {
    super(
      `a piece of work was not delivered to ${to}: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** A give that failed before its piece was written; `give_work` then says the label is unused. */
export class AGiveThatGaveNothing extends Error {
  constructor(
    readonly label: string,
    override readonly cause: unknown,
  ) {
    super(`${label} was not given: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}

/** What {@link describeUnavailable} may state beyond the reason itself. */
export interface UnavailableContext {
  /** How long a reservation has been waiting for its provider, ms. */
  openingForMs?: number
  /** The launch's idle limit without observed progress, ms. */
  waitedForMs?: number
  /** The row's own sentence for `cannot-be-reopened` and `never-started`, written for a person. */
  refusal?: string
  /**
   * The errno code for `machine-ran-short`. EMFILE is BroCrew's own descriptor limit,
   * so closing another app does not help. ENFILE, EAGAIN and ENOMEM are machine-wide.
   */
  shortage?: string
  /**
   * For folder refusals: the errno code, the path Node named (if any) and the syscall.
   * For `its-folder-is-gone`: the row's folder, with ENOENT.
   */
  folder?: { readonly code: string; readonly path: string | null; readonly syscall?: string | null }
  /** Set when the gesture was a reopen, so the sentence continues the existing conversation. */
  reopening?: true
  /** For `its-session-is-gone`: the conversation's address, for the person to point a new one at. */
  address?: string
  /**
   * What its provider said when it refused, quoted to the person. Absent when it gave no reason.
   */
  providerSaid?: string
  requiredToolsTimedOut?: true
  /**
   * `why` is why the list could not be read, or null when it names no default.
   * `model` is the named model when only its effort is missing, otherwise null.
   */
  listUnread?: {
    readonly provider: Provider
    readonly why: string | null
    readonly model: string | null
  }
}

/** Keeps reason, message and cause, so callers that classify by type see the same failure. */
export function saidOfAReopen(error: unknown): unknown {
  if (!(error instanceof SessionUnavailable) || error.context.reopening === true) return error
  return new SessionUnavailable(
    error.unavailable,
    error.message,
    { ...error.context, reopening: true },
    error.cause === undefined ? undefined : { cause: error.cause },
  )
}

export function unavailableOf(error: unknown): Unavailable | null {
  return error instanceof SessionUnavailable ? error.unavailable : null
}

/** What a failure says is unavailable, on itself or else on its direct cause. */
export function unavailableOn(error: unknown): Unavailable | null {
  return unavailableOf(error) ?? (error instanceof Error ? unavailableOf(error.cause) : null)
}

/**
 * A start that failed for a delivery, as the one shared fact a send reports: a provider session that
 * is gone, read down the cause chain, or any other failure with the reason its caller words.
 */
export function cannotRunOf(error: unknown, couldNotStart: string): CannotRun {
  const seen = new Set<Error>()
  while (error instanceof Error && !seen.has(error)) {
    if (unavailableOf(error) === 'its-session-is-gone') {
      return { code: 'provider-file-missing', reason: 'its provider session file is missing' }
    }
    seen.add(error)
    error = error.cause
  }
  return { code: 'could-not-start', reason: couldNotStart }
}

export function unavailableContextOf(error: unknown): UnavailableContext {
  return error instanceof SessionUnavailable ? error.context : {}
}

/** The calls whose `EACCES`/`EPERM` is about the folder that would HOLD the new entry. */
const CREATES_AN_ENTRY: readonly string[] = [
  'copyfile',
  'link',
  'mkdir',
  'open',
  'rename',
  'symlink',
]

/** Shared wording for a folder the disk refused. `fix` is null when no fix can be named. */
export function whatAFolderRefused(folder: UnavailableContext['folder']): {
  readonly failed: string
  readonly fix: string | null
} {
  const code = folder?.code
  const path = folder?.path ?? null
  const syscall = folder?.syscall ?? null
  const what =
    path === null
      ? 'make or write a folder it needs'
      : syscall === 'mkdir'
        ? `make the folder ${path}`
        : syscall === 'chmod'
          ? `set the permissions of ${path}`
          : `write ${path}`
  const could = `could not ${what}`
  if (code === 'EACCES' || code === 'EPERM') {
    // Creating an entry needs its parent's permission; changing existing metadata needs the entry's.
    if (path === null) {
      return {
        failed: `${could}, because it may not write where it needs to`,
        fix: 'Give BroCrew permission to write there',
      }
    }
    return syscall !== null && CREATES_AN_ENTRY.includes(syscall)
      ? {
          failed: `${could}, because it may not write in ${dirname(path)}`,
          fix: 'Give BroCrew permission to write to that folder',
        }
      : {
          failed: `${could}, because it may not change it`,
          fix: 'Give BroCrew permission to change it',
        }
  }
  if (code === 'EROFS')
    return { failed: `${could}, because that disk is read-only`, fix: 'Make it writable' }
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    return {
      failed: `${could}, because the disk or its quota is full`,
      fix: 'Free some space on it',
    }
  }
  if (code === 'ENOTDIR' || code === 'EEXIST') {
    return {
      failed: `${could}, because a file stands where a folder must be`,
      fix: 'Move that file',
    }
  }
  return { failed: could, fix: null }
}

/** The sentence a person reads: no session id, owner id or internal state name. */
export function describeUnavailable(reason: Unavailable, context: UnavailableContext = {}): string {
  const seconds = (ms: number): string => `${Math.round(ms / 1000)}s`
  /** Continues the existing conversation; "start it again" would make a new one. */
  const reopenIt = 'send it your message again'
  switch (reason) {
    case 'already-open':
      return 'This conversation is already open.'
    case 'already-open-elsewhere':
      return 'This conversation is already open in another window. Switch to that window to carry on with it.'
    case 'not-yours':
      // Says what happened and where the gesture belongs, and claims nothing about why this window
      // has the id — it may have read the conversation in the library a moment ago, which is
      // allowed and is not what was refused.
      return 'This conversation belongs to another window, so nothing was sent to it. Switch to that window to answer it or send to it.'
    case 'held-by-nobody':
      return 'No window holds this conversation. Take it over by pressing its row.'
    case 'a-person-must-answer':
      // Names no window: the caller may be an agent, and the conversation may have no holder.
      return 'Answering is a person’s decision. Open the conversation and answer it there.'
    case 'run-by-another-host':
      return 'Run by another part of BroCrew, so it was not opened here. It can continue here once that part has let it go.'
    case 'still-opening': {
      // States elapsed time only, with no launch limit: elapsed counts from the reservation,
      // the limit counts launch idleness, so together they could look contradictory.
      const forMs = context.openingForMs
      const waited = forMs === undefined ? '' : ` It has been opening for ${seconds(forMs)}.`
      return `This conversation is still opening — it is waiting for its agent to answer.${waited} It opens by itself when its agent answers; if its agent does not answer in time, BroCrew stops it.`
    }
    case 'took-too-long': {
      const boundMs = context.waitedForMs
      const forHowLong = boundMs === undefined ? 'during the idle wait' : `for ${seconds(boundMs)}`
      const stopped = `BroCrew observed no further launch progress ${forHowLong}, so it stopped waiting and requested cancellation.`
      return context.reopening === true
        ? `${stopped} The conversation is kept: ${reopenIt}.`
        : `${stopped} No conversation was made: start it again.`
    }
    case 'cancelled':
      return 'This conversation was stopped before it opened. Start it again whenever you are ready.'
    case 'still-closing':
      // The reopen arm runs after the reopen's own wait for the teardown;
      // neither arm says when, because the teardown has no limit.
      return context.reopening === true
        ? `BroCrew was still putting away this conversation's last session and waited as long as it will, so your message did not go in. To wait longer, ${reopenIt}.`
        : "BroCrew is still putting away this conversation's last session, so nothing was done to it. A message sent to it waits until that is done."
    case 'not-confirmed-stopped':
      return 'This conversation cannot continue yet: BroCrew has not finished putting away its last session. Continuing now could put two agents on one transcript.'
    case 'shutting-down':
      return 'BroCrew is shutting down, so this conversation was not opened.'
    case 'lost-its-place':
      return 'This conversation was closed while it was opening, so it did not open.'
    case 'machine-ran-short': {
      const didNot = context.reopening === true ? 'did not continue' : 'did not open'
      const then = context.reopening === true ? `then ${reopenIt}` : 'then start it again'
      return context.shortage === 'EMFILE'
        ? `This conversation ${didNot}: BroCrew had too many files open to start its agent. Quit and reopen BroCrew, ${then}.`
        : `This conversation ${didNot}: this machine ran short of open files, processes or memory as its agent was starting. Close an app you are not using, or quit and reopen BroCrew, ${then}.`
    }
    case 'its-folder-could-not-be-made': {
      const didNot = context.reopening === true ? 'did not continue' : 'did not open'
      const then = context.reopening === true ? `then ${reopenIt}` : 'then start it again'
      const { failed, fix } = whatAFolderRefused(context.folder)
      const lead = `This conversation ${didNot}: BroCrew ${failed}`
      return fix === null
        ? `${lead}. A person has to fix that folder before it can open.`
        : `${lead}. ${fix}, ${then}.`
    }
    case 'its-folder-is-gone': {
      const path = context.folder?.path ?? null
      const where = path === null ? 'the folder it ran in' : `the folder it ran in, ${path},`
      return `This conversation did not continue: ${where} is no longer there. Put that folder back, then ${reopenIt}.`
    }
    case 'its-provider-refused-it': {
      if (context.requiredToolsTimedOut === true) {
        return 'BroCrew’s tools didn’t load in time. Try again.'
      }
      const said = context.providerSaid
      const saying = said === undefined ? ' and gave no reason' : `, saying “${said}”`
      return context.reopening === true
        ? `This conversation did not continue: its provider refused to start it again${saying}. The conversation is kept, and its provider will refuse it the same way until what it refused is changed.`
        : `This conversation did not open: its provider refused to start it${saying}. No conversation was made, and starting it again will be refused the same way until what its provider refused is changed.`
    }
    case 'nothing-names-a-model': {
      if (context.listUnread === undefined) {
        return context.reopening === true
          ? 'Choose a connection and model to continue this conversation.'
          : 'This conversation did not open: a new conversation names its connection and its model, and one was left out, so no conversation was made. Choose both, then start it again.'
      }
      const on = PROVIDER_NAME[context.listUnread.provider]
      const why = context.listUnread.why ?? null
      const model = context.listUnread.model ?? null
      const half = model === null ? 'model' : 'effort'
      const cause =
        model === null
          ? why === null
            ? `${on} names no default model and effort, and nothing names a model for it`
            : `${on} could not be asked which models it offers (${why}), and nothing names a model for it`
          : why === null
            ? `${on} names no default effort to run “${model}” at, and nothing names one for it`
            : `${on} could not be asked which models it offers (${why}), and nothing names the effort “${model}” runs at`
      return context.reopening === true
        ? `This conversation did not continue: ${cause}. The conversation is kept: choose its ${half} in its settings, or ${reopenIt} once ${on} answers.`
        : `This conversation did not open: ${cause}, so no conversation was made. Name ${model === null ? 'a model' : 'its effort'}, or start it again once ${on} answers.`
    }
    case 'its-provider-could-not-be-started':
      return context.reopening === true
        ? 'This conversation did not continue: its provider could not be started again. The conversation is kept; if its provider fails the same way next time, a person has to look — BroCrew records why in its log.'
        : 'This conversation did not open: its provider could not be started, so no conversation was made. Start it again; if its provider fails the same way, a person has to look — BroCrew records why in its log.'

    case 'surface-gone':
      return 'The window that asked for this conversation went away before it opened, so no agent was started. Open it again.'
    case 'its-session-is-gone':
      return `This conversation can't run: its provider session file is missing. Its record above stays readable. To continue the job, start a new conversation and point it at ${context.address ?? 'this one'}.`
    case 'not-recorded':
      return 'There is no record of this conversation here.'
    case 'cannot-be-reopened':
    case 'never-started': {
      // The row's sentences mix clauses and noun phrases, so the lead ends in a colon.
      const said = context.refusal
      return said === undefined
        ? 'BroCrew could not continue this conversation. It is recorded here, but there is nothing to carry on from.'
        : `BroCrew could not continue this conversation: ${said}.`
    }
    case 'not-running':
      // Names no act, because both the claim and the hand-back reach it.
      return 'There was nothing in this conversation to act on just now. Send it a message to carry on with it.'
    case 'started-here':
      return 'You started this conversation, so there is nobody to hand it back to.'
    case 'read-only':
      // No provider reaches here, so it names every provider's folder.
      return `This conversation was found in ${A_PROVIDER_FOLDER}, which this app only reads. It can be read and exported, but not continued here.`
    case 'no-input-end':
      return 'This is a sub-agent conversation: another agent drove it, so it takes no message of its own. It can be read and exported.'
    case 'restored-elsewhere':
      return 'This conversation was restored from a bundle. BroCrew holds it and can show it, but no provider on this machine ever ran it, so there is nothing to carry on from.'
  }
}
