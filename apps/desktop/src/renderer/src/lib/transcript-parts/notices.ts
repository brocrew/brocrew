import type { NoticeItem, TranscriptItem } from '../transcript-message-contracts'
import type { TranscriptState } from '../transcript-state-contracts'
import type { TranscriptEvent } from '../../../../shared/conversation-events'
import { A_RENEWED_SIGN_IN_SAYS } from '../../../../shared/a-renewed-sign-in'
import { isRefusalRemedy, refusalForAPerson } from '../../../../shared/refusals'
import type { RefusalRemedy, RefusalTold } from '../../../../shared/refusals'
import { ownToolOf } from '../tool-inventory'
import { RECEIPT_CUT, withoutHandles } from '../outgoing-card'
import { nextId } from './items'
import { everyToolRow } from './cards'

export const REOPENED_ON_A_RENEWED_SIGN_IN = 'Reopened. Send your message again to continue.'
/** Its cut turn is about to go on: sent again now, the work would be asked for twice. */
export const REOPENED_AND_GOES_ON = 'Reopened. It carries on by itself in a moment.'
export const REOPENED_UNTIL_RESUME = 'Reopened. It carries on after Resume.'

/** Whether a reopened conversation's line still says that its cut turn goes on by itself. */
const saysItGoesOn = (state: TranscriptState): boolean =>
  state.renewedLine?.line.text === REOPENED_AND_GOES_ON ||
  state.renewedLine?.line.text === REOPENED_UNTIL_RESUME

/** What was promised will not come now, so the line says what the person can do. */
export function itDoesNotGoOnByItself(state: TranscriptState): void {
  if (saysItGoesOn(state)) state.renewedLine!.line.text = REOPENED_ON_A_RENEWED_SIGN_IN
}

/** The refused sign-in this turn's own row shows, when it has one. */
export const refusedSignInOf = (state: TranscriptState): NoticeItem['signIn'] =>
  state.turnErrorRows.filter((row) => row.signIn !== undefined).at(-1)?.signIn

/** The host's steps in reopening a conversation after a refused sign-in: said on the lines there are. */
export function followItsReopening(
  state: TranscriptState,
  event: Extract<TranscriptEvent, { type: 'work_recovery' }>,
): void {
  state.reopeningAfterARefusal = event.phase === 'pending'
  const refusal = refusedSignInOf(state)
  if (refusal !== undefined) {
    if (event.phase === 'pending') refusal.reopening = true
    else delete refusal.reopening
  }
  if (event.phase === 'pending' || !saysItGoesOn(state)) return
  if (event.waitsForResume === true) state.renewedLine!.line.text = REOPENED_UNTIL_RESUME
  else itDoesNotGoOnByItself(state)
}

export const REOPENED_FOR_WHAT_WAITED = 'Reopened. “Allow for this conversation” approvals reset.'

export const REPLACED_BY_A_NEW_CONVERSATION =
  'Couldn’t reopen. New messages go to the replacement without this history.'

export const TOOK_THE_PLACE_OF_ONE =
  'Replaces a conversation that couldn’t reopen. Its history isn’t here.'

/**
 * Third person on purpose: the reader is a person, not the agent; the model's own sentence stays in
 * main.
 */
const REMEDY_SAID: Readonly<Partial<Record<RefusalRemedy, string>>> = {
  'change-what-you-sent-and-call-again': 'it can change what it sent and call again',
  'shorten-the-summary-and-attach-the-long-form':
    'it can shorten the summary and give the path to the full version',
  'shorten-the-answer-or-put-the-long-form-in-a-file':
    'it can shorten it, or put it in a file and give its full path',
  // Not "from the choices offered": a free-form request offers none.
  'answer-every-part-the-request-asks-for': 'it can answer every part again, as asked',
  'offer-a-workspace-markdown-file-that-reads': 'it can offer a supported file instead',
}

/** Unknown or non-actionable remedies add nothing. */
function remedySaid(remedy: unknown): string | null {
  return isRefusalRemedy(remedy) ? (REMEDY_SAID[remedy] ?? null) : null
}

export function remedyClause(remedy: unknown): string {
  const said = remedySaid(remedy)
  return said === null ? '' : ` · ${said}`
}

export function notice(
  state: TranscriptState,
  level: NoticeItem['level'],
  text: string,
  providersWords = false,
  detail?: string,
): NoticeItem {
  const item: NoticeItem = {
    kind: 'notice',
    id: nextId(state, 'notice'),
    level,
    text,
    ...(providersWords ? { providersWords: true as const } : {}),
    ...(detail === undefined ? {} : { detail }),
  }
  state.items.push(item)
  return item
}

/** The last row a person sees: what a provider reports in passing is kept, but not drawn. */
export function lastDrawn({ items }: TranscriptState): TranscriptItem | undefined {
  let at = items.length - 1
  while (items[at]?.kind === 'unknown') at -= 1
  return items[at]
}

/** Takes rows this turn drew back out, for one that says it better. */
export function removeRows(state: TranscriptState, rows: readonly NoticeItem[]): void {
  const gone = new Set(rows.map((row) => row.id))
  state.items = state.items.filter((row) => !gone.has(row.id))
  state.turnErrorRows = state.turnErrorRows.filter((row) => !gone.has(row.id))
}

/**
 * Whether the last row is why this turn failed, in words, so no line below has to say that it did.
 * The last error recorded is that reason when it is the ending's own "turn failed: …", or when the
 * ending carries the same message. An ending without a message has its error just before it when it
 * is this app's own or about a refused key. Any other ending was given no reason.
 * A code, or a bare "unknown", is no reason in words. A sign-in has endings of its own.
 */
export function reasonStandsAbove(
  state: TranscriptState,
  event: Extract<TranscriptEvent, { type: 'turn' }>,
): boolean {
  const error = state.lastErrorEvent
  const row = lastDrawn(state)
  if (!error || error.progress || row?.kind !== 'notice') return false
  const own = event.providerFailure?.message
  const gaveTheReason =
    error.ending !== undefined
      ? error.ending !== ''
      : own !== undefined
        ? error.message.includes(own) || row.text.startsWith(own)
        : event.wordOf === 'this-app' || event.onAKey === true
  return (
    gaveTheReason &&
    /\s/.test(row.text) &&
    row.id !== state.lastError?.countsUp &&
    row.signIn === undefined &&
    row.signInRefused !== true &&
    state.turnErrorRows.some(({ id }) => id === row.id)
  )
}

type LimitWarning = TranscriptState['limitWarnings'][number]

/** Takes away the warnings of a usage limit that are over; one of another window stays. */
export function endLimitWarnings(
  state: TranscriptState,
  isOver: (warning: LimitWarning) => boolean,
): void {
  const over = state.limitWarnings.filter(isOver)
  if (over.length === 0) return
  state.limitWarnings = state.limitWarnings.filter((warning) => !over.includes(warning))
  removeRows(
    state,
    over.map(({ row }) => row),
  )
}

/** A provider that names no window may mean any of them. */
export const ofWindow =
  (window: string) =>
  (warning: LimitWarning): boolean =>
    warning.window === window || warning.window === '' || window === ''

/**
 * What a refusal for this limit makes untrue. Codex names its limits one way in a warning and
 * another in the refusal, so only another reset time shows that a warning is about another window.
 */
export const refusedAlong =
  (limit: { readonly window?: string | undefined; readonly resetsAt?: number | undefined }) =>
  (warning: LimitWarning): boolean =>
    warning.window === limit.window ||
    limit.resetsAt === undefined ||
    warning.resetsAt === null ||
    Math.abs(warning.resetsAt - limit.resetsAt) < 60_000

export const resetBy =
  (at: number | undefined) =>
  ({ resetsAt }: LimitWarning): boolean =>
    at !== undefined && resetsAt !== null && resetsAt <= at

/** The terminal's block replaces matching reasons while distinct diagnostics remain visible. */
export function blockNotice(
  state: TranscriptState,
  block: NonNullable<Extract<TranscriptEvent, { type: 'turn' }>['blocked']>,
): void {
  const matches = state.turnErrorRows.filter(
    (row) => row.text === block.reason || row.text === block.message,
  )
  const first = matches.shift()
  if (first === undefined) {
    notice(state, 'warn', block.message, true)
    return
  }
  first.text = block.message
  first.level = 'warn'
  first.providersWords = true
  removeRows(state, matches)
  state.turnErrorRows = state.turnErrorRows.filter((row) => row !== first)
}

export function signInNotice(
  state: TranscriptState,
  text: string,
  detail: string,
  retrying: boolean,
  needsSignIn = false,
  captions?: NonNullable<NoticeItem['signIn']>['captions'],
): void {
  const previous = state.items.find((item) => item.id === state.lastError?.signInNotice)
  const details = previous?.kind === 'notice' ? (previous.signIn?.details ?? []) : []
  const item: NoticeItem = {
    kind: 'notice',
    id: previous?.id ?? nextId(state, 'notice'),
    level: retrying ? 'warn' : 'error',
    text,
    signIn: {
      state: retrying ? 'retrying' : 'refused',
      ...(captions !== undefined ? { captions } : {}),
      ...(needsSignIn ? { needsSignIn: true as const } : {}),
      details: [...details, detail],
    },
  }
  if (previous?.kind === 'notice') Object.assign(previous, item)
  else state.items.push(item)
  state.lastError = { raw: detail, shown: text, signInNotice: item.id }
}

export function currentSignInNotice(state: TranscriptState): NoticeItem | null {
  const item = state.items.find((one) => one.id === state.lastError?.signInNotice)
  return item?.kind === 'notice' && item.signIn ? item : null
}

export function endSignInRetry(state: TranscriptState, stopped = false): void {
  const item = currentSignInNotice(state)
  if (item?.signIn?.state !== 'retrying') return
  item.signIn.state = 'ended'
  const text = item.signIn.captions?.[stopped ? 'stopped' : 'ended']
  if (text !== undefined) item.text = text
  item.level = 'info'
}

/** Called straight after notice(), so the last item is that notice. */
export function awaitItsReceipt(
  state: TranscriptState,
  tool: string,
  rail: string,
  told: RefusalTold | null,
): void {
  const drawn = state.items[state.items.length - 1]
  if (drawn?.kind !== 'notice') return
  state.refusalsAwaitingReceipt.push({ tool, rail, notice: drawn, told })
}

/**
 * Joins a waiting refusal to the answer its call got, by the recorded sentence, or by the rule's
 * name where none was recorded. More than one match joins nothing, except where the call's own row
 * says it: there, refusals in the same words are interchangeable.
 */
export function tellItsRefusal(
  state: TranscriptState,
  name: unknown,
  summary: string,
  printedElsewhere: boolean,
  matched?: (rail: string, line: NoticeItem) => void,
): RefusalTold | null {
  if (state.refusalsAwaitingReceipt.length === 0) return null
  const own = ownToolOf(state.tools.set, name)
  if (own === null) return null
  const cutAt = RECEIPT_CUT.exec(summary)?.index ?? 0
  const clipped = cutAt >= TOOL_RECEIPT_CUTOFF
  const answer = onOneLine(clipped ? summary.slice(0, cutAt) : summary)
  const matching = state.refusalsAwaitingReceipt.filter((waiting) => {
    if (waiting.tool !== own) return false
    const lead = `refused (${waiting.rail}): `
    const named = answer.startsWith(lead)
    if (!named && answer.startsWith('refused (')) return false
    const head = named ? answer.slice(lead.length) : answer
    if (waiting.told === null) return named
    const quote = onOneLine(waiting.told.text)
    return head.startsWith(quote) || (clipped && quote.startsWith(head))
  })
  const [first, ...others] = matching
  const alike = others.every(
    (one) => one.rail === first?.rail && one.told !== null && one.told.text === first.told?.text,
  )
  const only = others.length === 0 || (printedElsewhere && alike) ? first : undefined
  if (only === undefined) return null
  matched?.(only.rail, only.notice)
  state.refusalsAwaitingReceipt = state.refusalsAwaitingReceipt.filter((one) => one !== only)
  if (printedElsewhere) return only.told
  if (only.told !== null) {
    // Quote the recorded sentence rather than the receipt.
    only.notice.told = withoutHandles(only.told.text)
    if (only.told.dropped > 0) only.notice.toldInPart = true
    return only.told
  }
  const words = summary.slice(`refused (${only.rail}): `.length)
  const cut = RECEIPT_CUT.exec(words)
  only.notice.told = withoutHandles(cut === null ? words : words.slice(0, cut.index))
  if (cut !== null) only.notice.toldInPart = true
  return null
}

/** Codex hands an answer back with its line breaks as spaces. */
const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** An answer that ends in `…` of its own is shorter than the runtime's cut. */
const TOOL_RECEIPT_CUTOFF = 199

export function receiptOf(state: TranscriptState, callId: string): string | null {
  for (const row of everyToolRow(state))
    if (row.callId === callId) return row.result?.summary ?? null
  return null
}

export function toldClause(told: string | undefined, inPart = false): string {
  if (told === undefined) return ''
  const words = refusalForAPerson(told)
  return inPart ? ` · it was told, in part: “${words}”` : ` · it was told: “${words}”`
}

/**
 * Collects the notices this turn's errors drew, so a renewed sign-in can replace them.
 */
export function followTheTurnsErrors(
  state: TranscriptState,
  event: TranscriptEvent,
  from: number,
): void {
  // A renewal continues a turn that failed on a refused sign-in, so its ending notice is collected
  // too.
  if (
    event.type === 'error' ||
    (event.type === 'turn' &&
      event.state === 'failed' &&
      event.loginRefused === true &&
      event.blocked === undefined)
  ) {
    for (const item of state.items.slice(from)) {
      if (item.kind === 'notice') state.turnErrorRows.push(item)
    }
    return
  }
  if (event.type !== 'user_turn') return
  const renewed = state.renewedLine
  const continued =
    event.attribution === 'app_authored' && event.appNotice === 'a-turn-continued-after-sign-in'
  if (continued && renewed !== null) {
    removeRows(state, state.turnErrorRows)
    renewed.line.text = `${renewed.name} sign-in changed. The agent is carrying on.`
  } else if (
    renewed !== null &&
    event.carriesOn === true &&
    event.carriedOnAfterAccountChange === true
  ) {
    renewed.line.text = `${renewed.name} sign-in changed. The agent is carrying on.`
  } else if (event.carriesOn === true && renewed?.replacedCopy === true) {
    renewed.line.text = A_RENEWED_SIGN_IN_SAYS.carriedOn(renewed.name)
  } else if (saysItGoesOn(state)) {
    // Another message went in first, and the cut turn does not go on beside it.
    renewed!.line.text = 'Reopened.'
  }
  state.turnErrorRows = []
  state.lastErrorEvent = null
  state.renewedLine = null
}
