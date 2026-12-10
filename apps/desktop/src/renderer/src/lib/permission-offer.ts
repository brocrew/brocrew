import { heldProviderName } from './held-provider-names'
import type { PermissionDecision, Provider } from '../../../shared/runtime-ipc'

import type { NoPositiveBecause, PermissionOutcome, PermissionRequestEvent } from './transcript'

/**
 * Shared by PermissionCard.vue and attention.ts so the card and the queue draw the same
 * button row in the same order.
 */

const WIDE = 'allow_all_for_session' as const satisfies PermissionOutcome

/**
 * A number is the outcome's slot in the button row. 'apart' is never in the row: surfaces
 * draw it on its own, with a warning.
 */
const PLACE: Record<PermissionOutcome, number | 'apart'> = {
  allow: 0,
  allow_for_session: 1,
  // Keep each numbered entry on its own line: scripts/ui-live-smoke/step-82-setup.mjs reads
  // the row outcomes from this table with a per-line regex.
  allow_always: 2,
  deny: 3,
  cancel: 4,
  [WIDE]: 'apart',
}

/**
 * Kept apart from the runtime's ALWAYS_HONOURED because importing it would pull zod into
 * the renderer. the-card-nobody-could-answer.render.test.ts checks the two agree.
 */
const SENSE: Record<PermissionOutcome, 'allows' | 'refuses'> = {
  allow: 'allows',
  allow_for_session: 'allows',
  allow_all_for_session: 'allows',
  allow_always: 'allows',
  deny: 'refuses',
  cancel: 'refuses',
}

export function outcomeAllows(outcome: PermissionOutcome): boolean {
  return SENSE[outcome] === 'allows'
}

interface WideGrant {
  outcome: typeof WIDE
  label: string
}

export interface PermissionOffer {
  /** PLACE order, refusals first when primary is 'refuses'. The wide grant is never here. */
  row: PermissionOutcome[]
  wide: WideGrant | null
  /** 'refuses' when the ask is marked defaultToNo. Surfaces style their buttons from this value. */
  primary: 'allows' | 'refuses'
}

/** Fields of the permission_request event, so callers can pass the stored request as is. */
export interface AskMarks {
  readonly suppressAlwaysAllowRule?: true
  readonly defaultToNo?: true
  readonly providerReason?: string
  /**
   * 'a-policy-rule' marks providerReason as the text of a Codex exec-policy rule, drawn with
   * inItsRulesWords.
   */
  readonly providerReasonFrom?: 'a-policy-rule'
  readonly mcpToolCall?: { readonly server: string; readonly tool: string }
}

export function inTheProvidersWords(reason: string): string {
  return `The provider’s reason: “${reason}”`
}

/**
 * Quotes the whole policy sentence without splitting it: its head is the command the model
 * wrote, so a crafted command can contain its own "requires approval:". The quotes mark
 * the provider's words; they do not vouch for the command.
 */
export function inItsRulesWords(rule: string, provider: Provider | null): string {
  return provider === null
    ? `The provider’s rule: “${rule}”`
    : `${heldProviderName(provider) ?? 'The provider'}’s rule: “${rule}”`
}

export const THE_AGENT = 'The agent'

export function inTheAgentsWords(name: string | null, words: string): string {
  return `${name ?? THE_AGENT} says: “${words}”`
}

/** Names no provider: the suppressAlwaysAllowRule mark is on the provider-neutral event. */
export const GRANT_WITHHELD = 'Only one-time approval is available.'

/**
 * grantWithheld is dropped when the offer still has a conversation grant: it explains an
 * absence.
 */
export function whatTheMarksSay(
  marks: AskMarks,
  offer: PermissionOffer,
  provider: Provider | null = null,
): {
  readonly grantWithheld: string | null
  readonly defaultIsNo: string | null
  readonly providerReason: string | null
} {
  const offersAGrant = offer.wide !== null || offer.row.includes('allow_for_session')
  return {
    grantWithheld: marks.suppressAlwaysAllowRule === true && !offersAGrant ? GRANT_WITHHELD : null,
    defaultIsNo: offer.primary === 'refuses' ? DEFAULT_IS_NO : null,
    providerReason: !marks.providerReason
      ? null
      : marks.providerReasonFrom === 'a-policy-rule'
        ? inItsRulesWords(marks.providerReason, provider)
        : inTheProvidersWords(marks.providerReason),
  }
}

export const DEFAULT_IS_NO = 'Provider recommends declining.'

export const ALLOW_ONCE = 'Allow once'
export const ALLOW_FOR_THIS_CONVERSATION = 'Allow for this conversation'

export const ALLOWED_ONCE = 'Allowed once'

export const ALWAYS_ALLOW = 'Always allow'

/** Cancel's word on a card marked cancelStopsNothing, where pressing it stops no turn. */
export const CANCEL_REQUEST = 'Cancel request'

export const MCP_TOOL_KIND = 'MCP tool'

export const MCP_SERVER_KIND = 'MCP server'

export const ALLOW = 'Allow'

/** For a server card that shows a link to open; the press still sends allow. */
export const I_OPENED_IT = 'I opened it'

/**
 * An MCP tool card's label names no tool; mcpToolGrantCovers names the tool and server in
 * the warning.
 */
export function wideGrantLabel(action: string, marks: AskMarks = {}): string {
  if (marks.mcpToolCall !== undefined) return ALLOW_FOR_THIS_CONVERSATION
  // Says "for this conversation" so it cannot be confused with Always allow, which outlives the
  // conversation.
  return `Allow every ${action} call for this conversation`
}

export function mcpToolAsker(provider: Provider | null): string {
  const who = (provider === null ? undefined : heldProviderName(provider)) ?? 'The provider'
  return `${who} asks to run an MCP tool`
}

/** The runtime sends '' when it has no usable tool name. */
function theMcpTool(call: { readonly tool: string }): string {
  return call.tool === '' ? `this tool` : call.tool
}

/**
 * Does not claim the server's other tools will still be asked: Codex may run some without
 * asking.
 */
export function mcpToolGrantCovers(call: {
  readonly server: string
  readonly tool: string
}): string {
  return `⚠ Allows every call to ${theMcpTool(call)} on ${call.server}, whatever its input, for this conversation.`
}

/** Names the one tool and server so the grant does not read as covering every MCP tool. */
export function mcpToolGrantDoes(call: { readonly server: string; readonly tool: string }): string {
  return `allows every call to ${theMcpTool(call)} on ${call.server}, with any input, for this conversation`
}

export function wideGrantWarning(action: string, marks: AskMarks = {}): string {
  const call = marks.mcpToolCall
  if (call !== undefined) return mcpToolGrantCovers(call)
  const { lead, reach, rest } = wideGrantWarningParts(action)
  return `${lead}${reach}${rest}`
}

/** Split so the card can set the reach in bold. */
export function wideGrantWarningParts(action: string): {
  readonly lead: string
  readonly reach: string
  readonly rest: string
} {
  return {
    lead: '⚠ Allows ',
    reach: `any ${action} command`,
    rest: ' for this conversation, without asking again.',
  }
}

/** A settled card's persistence row when its answer granted nothing. */
const NOTHING_GRANTED = 'nothing granted'

/**
 * A settled card shows how long its answer granted for, not scope.persistence, which is the
 * widest the card could grant.
 */
const GRANTED_FOR: Record<PermissionOutcome, GrantedFor> = {
  allow: 'once',
  allow_for_session: 'session',
  [WIDE]: 'session',
  allow_always: 'always',
  deny: NOTHING_GRANTED,
  cancel: NOTHING_GRANTED,
}

export type GrantedFor = 'once' | 'session' | 'always' | typeof NOTHING_GRANTED

export function grantedFor(outcome: PermissionOutcome | null): GrantedFor {
  return outcome === null ? NOTHING_GRANTED : GRANTED_FOR[outcome]
}

/**
 * Each sentence says what is missing, never what it was, and ends with what the person can
 * still do.
 */
const NO_POSITIVE_SAYS: Record<NoPositiveBecause, string> = {
  'could-not-describe-the-grant': 'Approval scope unavailable. You can decline.',
  'could-not-represent-the-answers': 'Approval options unavailable. You can decline.',
  'none-was-offered': 'No approval option offered. You can decline.',
}

export function noPositiveSays(because: NoPositiveBecause): string {
  return NO_POSITIVE_SAYS[because]
}

export interface NoWayToAllow {
  /** The adapter's own word, kept beside the sentence so a test can name the case. */
  readonly why: NoPositiveBecause
  readonly says: string
}

/**
 * The offer, not the reason word, decides whether there is a way to allow: the two are
 * independent on the wire.
 */
export function noWayToAllow(
  because: NoPositiveBecause | undefined,
  offer: PermissionOffer,
): NoWayToAllow | null {
  // The wholesale grant is a way to allow even though it is never in the row.
  if (because === undefined || offer.wide !== null || offer.row.some(outcomeAllows)) return null
  return { why: because, says: noPositiveSays(because) }
}

/**
 * Sorts by PLACE, not the provider's order, so a slot means the same choice on every
 * surface; a duplicate offer gives one button.
 */
export function permissionOffer(
  available: readonly PermissionOutcome[],
  action: string,
  marks: AskMarks = {},
): PermissionOffer {
  const offered = new Set(available)
  const placed = (Object.keys(PLACE) as PermissionOutcome[])
    .filter((outcome) => offered.has(outcome) && typeof PLACE[outcome] === 'number')
    .sort((a, b) => (PLACE[a] as number) - (PLACE[b] as number))
  const refusesFirst = marks.defaultToNo === true
  const row = refusesFirst
    ? [...placed.filter((one) => !outcomeAllows(one)), ...placed.filter(outcomeAllows)]
    : placed
  return {
    row,
    wide: offered.has(WIDE) ? { outcome: WIDE, label: wideGrantLabel(action, marks) } : null,
    primary: refusesFirst ? 'refuses' : 'allows',
  }
}

/**
 * A fresh literal per outcome, because Electron cannot structured-clone a Vue Proxy from
 * caller state. Sends no updatedInput or deny message: a surface that sends one must show
 * what it edits.
 */
export function permissionDecisionFor(outcome: PermissionOutcome): PermissionDecision {
  switch (outcome) {
    case 'allow':
      return { outcome: 'allow' }
    case 'allow_for_session':
      return { outcome: 'allow_for_session' }
    case 'allow_all_for_session':
      return { outcome: 'allow_all_for_session' }
    case 'allow_always':
      return { outcome: 'allow_always' }
    case 'deny':
      return { outcome: 'deny' }
    case 'cancel':
      return { outcome: 'cancel' }
  }
}

type GrantRules = NonNullable<
  NonNullable<PermissionRequestEvent['scope']['grants']>['allow_for_session']
>

/**
 * Claude's Read(//<dir>/**). Only the // form is a path from the root (/ is relative to the
 * settings file, a bare path to the working folder).
 */
const A_FOLDER_FROM_THE_ROOT = /^\/\/(.+)\/\*\*$/

/** A command rule with any further arguments — `make build *`, `npm run test:*` — and its prefix. */
const A_COMMAND_PREFIX = /^(.*\S)(?: \*|:\*)$/

function ruleSaid(rule: GrantRules[number], cwd?: string): string {
  switch (rule.kind) {
    case 'tool': {
      const folder = rule.tool === 'Read' ? A_FOLDER_FROM_THE_ROOT.exec(rule.content ?? '') : null
      if (folder !== null) return `reading from /${folder[1]} (${rule.tool}(${rule.content}))`
      const on = rule.server === undefined ? '' : ` on ${rule.server}`
      if (rule.server !== undefined && rule.tool === '') {
        return rule.content === undefined
          ? `every call to this tool${on}`
          : `this tool (${rule.content})${on}`
      }
      if (rule.content === undefined) return `every ${rule.tool} call${on}`
      // Same words as a command-prefix rule.
      const prefix = A_COMMAND_PREFIX.exec(rule.content)
      return prefix !== null
        ? `commands starting with ${prefix[1]} (${rule.tool}(${rule.content}))${on}`
        : `${rule.tool}(${rule.content})${on}`
    }
    case 'mode':
      // acceptEdits covers edits inside the working folders, so it is not said as "every file
      // edit".
      return rule.mode === 'acceptEdits'
        ? 'edits in its working folders, without asking'
        : rule.mode === 'bypassPermissions'
          ? 'every action, without asking'
          : `${rule.mode} mode`
    case 'directory':
      // A directory rule for the conversation's own folder adds nothing.
      return sameFolder(rule.path, cwd)
        ? `working in ${rule.path} (its current folder; you’re still asked)`
        : `working in ${rule.path}`
    case 'command-prefix':
      return `commands starting with ${rule.prefix.join(' ')}`
  }
}

/**
 * For surfaces that list installed rules (KeptRules.vue, standing-grants.ts).
 */
export function grantRulesSaid(rules: GrantRules, cwd?: string): string {
  return rules.map((rule) => ruleSaid(rule, cwd)).join('; ')
}

export function conversationGrantCovers(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  readonly cwd?: string
}): string | null {
  if (!(scope.availableDecisions ?? []).includes('allow_for_session')) return null
  const rules = scope.grants?.allow_for_session ?? []
  if (rules.length === 0) return null
  return rules.map((rule) => ruleSaid(rule, scope.cwd)).join('; ')
}

/** Two spellings of one folder, as far as a renderer can tell — a trailing separator apart. */
function sameFolder(a: string, b: string | undefined): boolean {
  if (b === undefined || b === '') return false
  const bare = (path: string): string => path.replace(/[\\/]+$/, '')
  return bare(a) === bare(b)
}

/**
 * allow_for_session installs the provider's own rule, which can be wider than this one
 * action, so the line lists the rules.
 */
export function conversationGrantSaid(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  readonly cwd?: string
}): string | null {
  const covers = conversationGrantCovers(scope)
  return covers === null ? null : `for this conversation, its grant covers: ${covers}`
}

/**
 * alsoForThisConversation: on Claude, Always allow also installs the allow_for_session rules,
 * so it lists those not already in rules, minus the own-folder rule.
 */
export interface KeptGrant {
  readonly rules: string | null
  readonly file: string | null
  readonly alsoForThisConversation: string | null
}

export function keptGrantOf(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  readonly cwd?: string
}): KeptGrant | null {
  if (!(scope.availableDecisions ?? []).includes('allow_always')) return null
  const kept = (scope.grants?.allow_always ?? []).map((rule) => ruleSaid(rule, scope.cwd))
  // A directory rule for the conversation's own folder adds nothing, so it is left out of what
  // the press also covers.
  const here = (scope.grants?.allow_for_session ?? [])
    .filter((rule) => !(rule.kind === 'directory' && sameFolder(rule.path, scope.cwd)))
    .map((rule) => ruleSaid(rule, scope.cwd))
  const also = here.filter((said) => !kept.includes(said))
  return {
    rules: kept.length === 0 ? null : kept.join('; '),
    file: scope.grants?.alwaysFile ?? null,
    alsoForThisConversation: also.length === 0 ? null : also.join('; '),
  }
}

export function keptGrantSaid(kept: KeptGrant | null): string | null {
  if (kept === null) return null
  const what = kept.rules ?? 'the provider’s rule for this request (unnamed here)'
  const where = kept.file === null ? 'where, this request does not say' : `in ${kept.file}`
  const also =
    kept.alsoForThisConversation === null
      ? ''
      : `; for this conversation it also covers: ${kept.alsoForThisConversation}`
  return `beyond this conversation, its grant keeps: ${what} — ${where}${also}`
}
