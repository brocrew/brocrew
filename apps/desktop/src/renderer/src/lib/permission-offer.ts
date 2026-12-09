import { heldProviderName } from './held-provider-names'
import type { PermissionDecision, Provider } from '../../../shared/runtime-ipc'

import type { NoPositiveBecause, PermissionOutcome, PermissionRequestEvent } from './transcript'

/**
 * Decides once, for every permission surface (PermissionCard.vue and attention.ts), which
 * offered outcomes are buttons in the row, in what order, and that allow_all_for_session is
 * drawn apart from the row. Button words shared across surfaces are the constants in this file.
 */

const WIDE = 'allow_all_for_session' as const satisfies PermissionOutcome

/**
 * A Record so that a new PermissionOutcome does not compile until it is placed here.
 * A number is the outcome's slot in the button row. 'apart' is never in the row: surfaces
 * draw it after the row, with its own warning. permissionOffer puts refusals first on a
 * defaultToNo ask.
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
 * A Record so that a new outcome must be classed as allowing or refusing. Kept apart from the
 * runtime's ALWAYS_HONOURED because a value import from there would pull zod into the renderer
 * bundle. the-card-nobody-could-answer.render.test.ts checks that the two agree.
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

/** What every surface may draw for one permission request. */
export interface PermissionOffer {
  /**
   * The offered outcomes in PLACE order (refusals first when primary is 'refuses').
   * allow_all_for_session is never in the row; it is in wide.
   */
  row: PermissionOutcome[]
  /** Null when the request does not offer allow_all_for_session. */
  wide: WideGrant | null
  /**
   * 'refuses' when the ask is marked defaultToNo (the row then leads with refusals and the card
   * draws the allowing buttons unfilled), otherwise 'allows'. Decided here, next to the order, so
   * surfaces style from one value.
   */
  primary: 'allows' | 'refuses'
}

/**
 * The optional fields of a permission_request event (events-requests.ts) that this module
 * reads, so callers pass the stored request as is (PermissionCard and attention.ts pass
 * item.request).
 */
export interface AskMarks {
  readonly suppressAlwaysAllowRule?: true
  readonly defaultToNo?: true
  readonly providerReason?: string
  /**
   * 'a-policy-rule' marks providerReason as the text of a Codex exec-policy rule, drawn with
   * inItsRulesWords.
   */
  readonly providerReasonFrom?: 'a-policy-rule'
  /**
   * Set only on a card Codex raised before running an MCP tool. The runtime takes the tool from
   * Codex's own tool-call item, not from question text, because a server can send a form that
   * looks like Codex's.
   */
  readonly mcpToolCall?: { readonly server: string; readonly tool: string }
}

/**
 * Quotes the provider's reason under a label instead of rewording it. Names no provider,
 * because the field is on the provider-neutral event.
 */
export function inTheProvidersWords(reason: string): string {
  return `The provider’s reason: “${reason}”`
}

/**
 * Quotes the whole policy sentence and does not split it: its head is the command the model
 * wrote, so a crafted command can contain its own "requires approval:". The quotation marks
 * show where the provider's words start and end; they do not vouch for the command. Names the
 * provider through heldProviderName when known, otherwise "The provider".
 */
export function inItsRulesWords(rule: string, provider: Provider | null): string {
  return provider === null
    ? `The provider’s rule: “${rule}”`
    : `${heldProviderName(provider) ?? 'The provider'}’s rule: “${rule}”`
}

/** Who is quoted when a surface has no name for the agent. */
export const THE_AGENT = 'The agent'

/**
 * Words the model wrote (the request's agentReason), quoted under the agent's name (THE_AGENT
 * when there is none), in the same form inTheProvidersWords uses for the provider.
 */
export function inTheAgentsWords(name: string | null, words: string): string {
  return `${name ?? THE_AGENT} says: “${words}”`
}

/**
 * Explains why no conversation grant is offered on an ask the provider marked
 * suppressAlwaysAllowRule (the runtime withholds the session grants). Names no provider,
 * because the mark is on the neutral event.
 */
export const GRANT_WITHHELD = 'Only one-time approval is available.'

/**
 * Used by both PermissionCard and attention.ts. grantWithheld appears only when the offer has
 * neither allow_for_session in the row nor a wide grant, because the sentence explains an
 * absence. defaultIsNo follows offer.primary. providerReason is drawn
 * as the provider's rule when providerReasonFrom is 'a-policy-rule', otherwise as its reason.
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

/**
 * Shown when the ask is marked defaultToNo (offer.primary 'refuses'), to explain why the
 * refusals come first.
 */
export const DEFAULT_IS_NO = 'Provider recommends declining.'

/**
 * ALLOW_ONCE is allow's button word on a Codex MCP tool card. ALLOW_FOR_THIS_CONVERSATION is
 * allow_for_session's word on every surface and the MCP wholesale grant's label
 * (wideGrantLabel).
 */
export const ALLOW_ONCE = 'Allow once'
export const ALLOW_FOR_THIS_CONVERSATION = 'Allow for this conversation'

/** What an answered MCP tool card reads back after Allow once, in its button's word. */
export const ALLOWED_ONCE = 'Allowed once'

/**
 * allow_always's button word on every surface. What it keeps, and where, is said separately
 * (keptGrantOf / keptGrantSaid).
 */
export const ALWAYS_ALLOW = 'Always allow'

/** Cancel's word on a card marked cancelStopsNothing, where pressing it stops no turn. */
export const CANCEL_REQUEST = 'Cancel request'

/** The kind chip on a card carrying mcpToolCall, in place of request.kind. */
export const MCP_TOOL_KIND = 'MCP tool'

/** The kind chip on a permission card an MCP server raised (mcpServerAsks). */
export const MCP_SERVER_KIND = 'MCP server'

/**
 * Allow's word on a server's card and in attention.ts's OUTCOME_LABEL, so the surfaces share
 * one word.
 */
export const ALLOW = 'Allow'

/**
 * Allow's word on a server card that shows a link for the person to open. The press sends the
 * server accept.
 */
export const I_OPENED_IT = 'I opened it'

/**
 * The tool name comes from request.action because the renderer does not know which tools
 * exist. On an MCP tool card the label is ALLOW_FOR_THIS_CONVERSATION and names no tool; the
 * warning (mcpToolGrantCovers) names the tool and server.
 */
export function wideGrantLabel(action: string, marks: AskMarks = {}): string {
  if (marks.mcpToolCall !== undefined) return ALLOW_FOR_THIS_CONVERSATION
  // Says "for this conversation" so it cannot be confused with Always allow, which outlives the
  // conversation.
  return `Allow every ${action} call for this conversation`
}

/**
 * Who asks, on a card Codex raised before running an MCP tool. Names the provider when known,
 * otherwise "The provider".
 */
export function mcpToolAsker(provider: Provider | null): string {
  const who = (provider === null ? undefined : heldProviderName(provider)) ?? 'The provider'
  return `${who} asks to run an MCP tool`
}

/**
 * The runtime sends '' when it could not clean the tool name (server-requests.ts); that reads
 * as "this tool".
 */
function theMcpTool(call: { readonly tool: string }): string {
  return call.tool === '' ? `this tool` : call.tool
}

/**
 * Says what the grant covers (this tool, any input, this conversation). It does not claim the
 * server's other tools will still be asked: Codex may run some without asking.
 */
export function mcpToolGrantCovers(call: {
  readonly server: string
  readonly tool: string
}): string {
  return `⚠ Allows every call to ${theMcpTool(call)} on ${call.server}, whatever its input, for this conversation.`
}

/**
 * The line under the conversation grant on an MCP tool card. It names the one tool and server
 * so it does not read as every MCP tool.
 */
export function mcpToolGrantDoes(call: { readonly server: string; readonly tool: string }): string {
  return `allows every call to ${theMcpTool(call)} on ${call.server}, with any input, for this conversation`
}

/**
 * The warning drawn with the wholesale grant, as one string (attention.ts). The card draws the
 * same text from wideGrantWarningParts and mcpToolGrantCovers.
 */
export function wideGrantWarning(action: string, marks: AskMarks = {}): string {
  const call = marks.mcpToolCall
  if (call !== undefined) return mcpToolGrantCovers(call)
  const { lead, reach, rest } = wideGrantWarningParts(action)
  return `${lead}${reach}${rest}`
}

/**
 * Split so the card can set the reach in bold; wideGrantWarning joins the parts for surfaces
 * that draw it whole.
 */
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
 * widest thing the card could grant. A Record so a new outcome must be mapped.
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

/** Null (a card that closed with no answer) is NOTHING_GRANTED. */
export function grantedFor(outcome: PermissionOutcome | null): GrantedFor {
  return outcome === null ? NOTHING_GRANTED : GRANTED_FOR[outcome]
}

/**
 * Keyed by the runtime's NoPositiveBecause word, so a new reason does not compile until it has
 * a sentence. The sentences do not name the shape that could not be described, and each ends
 * with what the person can still do (decline).
 */
const NO_POSITIVE_SAYS: Record<NoPositiveBecause, string> = {
  'could-not-describe-the-grant': 'Approval scope unavailable. You can decline.',
  'could-not-represent-the-answers': 'Approval options unavailable. You can decline.',
  'none-was-offered': 'No approval option offered. You can decline.',
}

export function noPositiveSays(because: NoPositiveBecause): string {
  return NO_POSITIVE_SAYS[because]
}

/**
 * For a request off the wire that offers nothing and gives no reason (for example a replayed
 * older ledger or an unknown adapter). A surface must not add refusals the far side may not
 * honour, and the sentence names no one.
 */
export const NO_ANSWER_ON_THIS_REQUEST = 'No answers offered.'

/**
 * For a request whose row has only refusals and no reason word (for example an older stored
 * request). It states only what is visible and what the person can still do.
 */
export const NO_REASON_ON_THIS_REQUEST = 'Can’t allow this one. You can still refuse.'

/** Why nothing on a card can allow its request, and the sentence that says so. */
export interface NoWayToAllow {
  /**
   * The adapter's own word, or one of the two residuals for a request that carried none — kept
   * beside the sentence so a test can name the case without matching on copy.
   */
  readonly why: NoPositiveBecause | 'not-said' | 'nothing-at-all'
  /** {@link noPositiveSays} for {@link why}, or one of the two residual constants. */
  readonly says: string
}

/**
 * The offer decides whether there is a way to allow (an allowing outcome in the row, or a wide
 * grant), because the reason word and the offer are independent on the wire. The word only
 * picks the sentence. With no word, an empty row and a refusals-only row get the two residual
 * sentences.
 */
export function noWayToAllow(
  because: NoPositiveBecause | undefined,
  offer: PermissionOffer,
): NoWayToAllow | null {
  // The wholesale grant is a way to allow even though it is never in the row.
  if (offer.wide !== null || offer.row.some(outcomeAllows)) return null
  if (because !== undefined) return { why: because, says: noPositiveSays(because) }
  return offer.row.length === 0
    ? { why: 'nothing-at-all', says: NO_ANSWER_ON_THIS_REQUEST }
    : { why: 'not-said', says: NO_REASON_ON_THIS_REQUEST }
}

/**
 * Takes the outcomes, action and marks rather than the whole request, so the overview and the
 * card can each pass what they hold. Ignores the provider's order and sorts by PLACE so a slot
 * means the same choice on every surface; a defaultToNo ask puts refusals first. Built from
 * PLACE's keys, so a duplicate offer gives one button.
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
  // A defaultToNo ask leads with its refusals; nothing is added or dropped, only the order
  // changes.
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
 * Builds a fresh literal per outcome, so a Vue reactive Proxy from caller state never reaches
 * ipcRenderer.invoke, which cannot structured-clone one. Sends no updatedInput or deny
 * message: a surface that sends one must show what it edits. A switch rather than a Record,
 * because allow and deny are different shapes of PermissionDecision; a new outcome fails to
 * compile here.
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
 * Matches Claude's Read(//<dir>/**) rule. Only the // form names a folder from the root (a
 * single / is relative to the settings file, a bare path to the working folder), so only it is
 * said as "reading from <dir>", with the rule kept beside the words.
 */
const A_FOLDER_FROM_THE_ROOT = /^\/\/(.+)\/\*\*$/

/** A command rule with any further arguments — `make build *`, `npm run test:*` — and its prefix. */
const A_COMMAND_PREFIX = /^(.*\S)(?: \*|:\*)$/

/** One rule a grant installs, in words a person weighs. */
function ruleSaid(rule: GrantRules[number], cwd?: string): string {
  switch (rule.kind) {
    case 'tool': {
      const folder = rule.tool === 'Read' ? A_FOLDER_FROM_THE_ROOT.exec(rule.content ?? '') : null
      if (folder !== null) return `reading from /${folder[1]} (${rule.tool}(${rule.content}))`
      const on = rule.server === undefined ? '' : ` on ${rule.server}`
      // An empty tool name on a server's rule reads "this tool", as in theMcpTool.
      if (rule.server !== undefined && rule.tool === '') {
        return rule.content === undefined
          ? `every call to this tool${on}`
          : `this tool (${rule.content})${on}`
      }
      if (rule.content === undefined) return `every ${rule.tool} call${on}`
      // A rule ending in ' *' or ':*' is said as "commands starting with ...", the same words as a
      // command-prefix rule, with the rule itself beside them.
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
      // A directory rule for the conversation's own folder adds nothing, so the words say the
      // person is still asked.
      return sameFolder(rule.path, cwd)
        ? `working in ${rule.path} (its current folder; you’re still asked)`
        : `working in ${rule.path}`
    case 'command-prefix':
      return `commands starting with ${rule.prefix.join(' ')}`
  }
}

/**
 * For surfaces that hold installed rules without a request scope (KeptRules.vue,
 * standing-grants.ts).
 */
export function grantRulesSaid(rules: GrantRules, cwd?: string): string {
  return rules.map((rule) => ruleSaid(rule, cwd)).join('; ')
}

/**
 * The allow_for_session rules in words, read by the line under that button (PermissionCard,
 * attention.ts) and by conversationGrantSaid. Null when allow_for_session is not offered or
 * carries no rules; surfaces then fall back to a line that does not name the rule.
 */
export function conversationGrantCovers(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  /** The conversation's folder; a directory rule for it is said as adding nothing. */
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
 * allow_for_session installs the provider's own rule for the ask, which can be wider than the
 * one action, so the line lists the rules it installs. Null as in conversationGrantCovers.
 */
export function conversationGrantSaid(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  /** The conversation's folder; a directory rule for it is said as adding nothing. */
  readonly cwd?: string
}): string | null {
  const covers = conversationGrantCovers(scope)
  return covers === null ? null : `for this conversation, its grant covers: ${covers}`
}

/**
 * What Always allow keeps and where, read from scope.grants. rules: allow_always's rules in
 * words, null when the request names none. file: alwaysFile verbatim, null when not given.
 * alsoForThisConversation: allow_for_session rules not already in rules, minus a directory
 * rule for the conversation's own folder, because on Claude pressing Always allow also
 * installs those (permission.ts). keptGrantOf returns null when allow_always is not offered.
 */
export interface KeptGrant {
  readonly rules: string | null
  readonly file: string | null
  readonly alsoForThisConversation: string | null
}

export function keptGrantOf(scope: {
  readonly availableDecisions?: readonly string[]
  readonly grants?: PermissionRequestEvent['scope']['grants']
  /**
   * The conversation's folder, used by ruleSaid's directory arm and to drop the own-folder rule.
   */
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

/**
 * The kept grant as one disclosure line, for the card's kept-grant row and attention.ts's
 * scope line. Null when kept is null.
 */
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
