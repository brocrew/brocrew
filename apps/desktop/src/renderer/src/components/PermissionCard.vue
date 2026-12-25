<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, useId, watch, watchEffect } from 'vue'
import type { PermissionDecision, Provider } from '../../../shared/runtime-ipc'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import {
  ALLOW,
  I_OPENED_IT,
  ALLOWED_ONCE,
  ALLOW_FOR_THIS_CONVERSATION,
  ALLOW_ONCE,
  ALWAYS_ALLOW,
  CANCEL_REQUEST,
  MCP_SERVER_KIND,
  MCP_TOOL_KIND,
  inTheAgentsWords,
  mcpToolAsker,
  mcpToolGrantCovers,
  mcpToolGrantDoes,
  noWayToAllow,
  outcomeAllows,
  permissionDecisionFor,
  conversationGrantCovers,
  conversationGrantSaid,
  keptGrantOf,
  keptGrantSaid,
  permissionOffer,
  whatTheMarksSay,
  wideGrantWarningParts,
  grantedFor,
} from '../lib/permission-offer'
import { serversAskOf, whatThisAnswerDoes } from '../lib/user-input-offer'
import CardTime from './CardTime.vue'
import { whoAnsweredIt } from '../../../shared/who-did-it'
import type { RequestDraft, TakenWithoutThisWindow } from '../lib/session-record'
import type { PermissionItem, PermissionOutcome, TranscriptItem } from '../lib/transcript'
import { escaped } from '../lib/named-in-a-reply'
import { usePathsIn, type PathsHere } from '../composables/useMessagePaths'
import AnswerElsewhere from './AnswerElsewhere.vue'
import CopyButton from './CopyButton.vue'
import PathFailure from './PathFailure.vue'
import PathsInText from './PathsInText.vue'
import MarkdownWords from './MarkdownWords.vue'

/**
 * The card offers only the decisions in the request's scope (narrowed by queueOutcomes in a queue).
 * and warns when scope.underDisclosed says approval covers more than shown.
 */
const props = defineProps<{
  item: PermissionItem & Pick<TranscriptItem, 'at'>
  compact?: boolean
  stackAnswers?: boolean
  queueSent?: boolean
  queueOutcomes?: readonly PermissionOutcome[]
  /**
   * Sent and open state live on the session record, keyed by request id, so a re-fold that rebuilds
   * rows does not collapse an opened card or re-enable a sent answer. Absent: the card keeps its
   * own.
   */
  draft?: RequestDraft
  /** The conversation's agent name, used to phrase agentReason as that agent's words. */
  ownAgent?: string | null
  /**
   * Names whose rule a provider reason quotes (whatTheMarksSay) and who asks on an MCP tool card.
   */
  provider?: Provider | null
  /**
   * Set when another window, or none, holds the conversation; a pending card is then read-only
   * and shows AnswerElsewhere.
   */
  takenWithoutThisWindow?: TakenWithoutThisWindow | null
  paths?: PathsHere | null
}>()
const emit = defineEmits<{
  decide: [requestId: string, decision: PermissionDecision]
  takeItOver: []
}>()

const ownDraft = reactive<RequestDraft>({
  answers: new Map(),
  sent: false,
  answered: false,
  open: false,
})
const draft = computed(() => props.draft ?? ownDraft)

const LABELS: Record<PermissionOutcome, string> = {
  allow: 'Approve',
  allow_for_session: ALLOW_FOR_THIS_CONVERSATION,
  // The wide button shows offer.wide.label, not this entry; it keeps the map exhaustive over
  // PermissionOutcome.
  allow_all_for_session: 'Allow all for this conversation',
  allow_always: ALWAYS_ALLOW,
  deny: 'Deny',
  cancel: 'Cancel turn',
}

const scope = computed(() => props.item.request.scope)

const paths = usePathsIn(
  () => props.paths,
  () =>
    [
      props.item.request.summary ?? '',
      props.item.request.detail,
      scope.value.cwd ?? '',
      ...scope.value.paths,
    ].map(escaped),
)

/**
 * Set on the card Codex raises before an MCP tool runs; the MCP-specific labels, verdict,
 * warning and button line key on it.
 */
const mcpCall = computed(() => props.item.request.mcpToolCall)

/**
 * Set when an MCP server itself asks the person (mcpServerAsks); labelOf and verdict check it
 * before mcpCall.
 */
const serversAsk = computed(() => serversAskOf(props.item.request))

/** The link an MCP server asks the person to open, as the server sent it. */
const serverLink = computed(() => props.item.request.mcpServerAsks?.url || null)

function labelOf(outcome: PermissionOutcome): string {
  if (outcome === 'allow' && serversAsk.value?.opensALink === true) return I_OPENED_IT
  if (outcome === 'allow' && serversAsk.value !== undefined) return ALLOW
  if (outcome === 'allow' && mcpCall.value !== undefined) return ALLOW_ONCE
  if (outcome === 'cancel' && props.item.request.cancelStopsNothing === true) return CANCEL_REQUEST
  return LABELS[outcome]
}

/**
 * The row, the wide grant and their order come from permissionOffer, which attention.ts also
 * calls, so the card and Waiting on you draw the same buttons. The wide grant is never in the row.
 */
const offer = computed(() =>
  permissionOffer(scope.value.availableDecisions, props.item.request.action, props.item.request),
)

/** In a queue, only the outcomes the queue can send are drawn; elsewhere the whole row is. */
const offeredHere = (outcome: PermissionOutcome): boolean =>
  props.queueOutcomes?.includes(outcome) ?? true
const offered = computed(() => offer.value.row.filter(offeredHere))
const showOffer = computed(
  () => props.stackAnswers || props.queueOutcomes === undefined || props.queueOutcomes.length > 0,
)

/**
 * The provider's marks and its reason as sentences, from whatTheMarksSay, which attention.ts uses
 * too.
 */
const marksSay = computed(() =>
  whatTheMarksSay(props.item.request, offer.value, props.provider ?? null),
)

/** The model's agentReason phrased as its agent's words; null when the request has none. */
const agentSays = computed(() =>
  props.item.request.agentReason
    ? inTheAgentsWords(props.ownAgent ?? null, props.item.request.agentReason)
    : null,
)

/**
 * The wholesale grant covers every use of the tool, so it is drawn apart from the row under its
 * own warning and not in the filled approve style; a click aimed at a row button cannot reach it.
 */
const wide = computed(() => offer.value.wide)

/**
 * Why nothing here allows the request, in the adapter's noPositiveBecause words, from noWayToAllow,
 * which attention.ts also uses.
 */
const cannotAllow = computed(() => noWayToAllow(scope.value.noPositiveBecause, offer.value))
/** What allow_for_session's rule covers, in words; null when the row does not offer it. */
const grantCovers = computed(() =>
  offer.value.row.includes('allow_for_session') ? conversationGrantSaid(scope.value) : null,
)
/**
 * What Always allow keeps and where; null when the request does not offer it. The button line and
 * the kept grant row both read it, as attention.ts does.
 */
const keeps = computed(() => keptGrantOf(scope.value))
const keptSaid = computed(() => keptGrantSaid(keeps.value))
/**
 * Always allow is drawn outlined, never filled, so a grant that outlives the conversation does
 * not read as the expected click.
 */
function keptBeyond(outcome: PermissionOutcome): boolean {
  return outcome === 'allow_always'
}
/**
 * Whether Always allow keeps a command-prefix rule; keptRuleSaid decides when the proposal row
 * says so.
 */
const keepsARule = computed(() =>
  (scope.value.grants?.allow_always ?? []).some((rule) => rule.kind === 'command-prefix'),
)
/** Only while pending or when the answer was Always allow; any other answer applied no rule. */
const keptRuleSaid = computed(
  () => keepsARule.value && (!answered.value || props.item.outcome === 'allow_always'),
)
const answered = computed(() => props.item.outcome !== null || props.item.note !== null)

/** Pending while another window, or none, holds the conversation: no decision is offered here. */
const answeredElsewhere = computed(
  () => !answered.value && (props.takenWithoutThisWindow ?? null) !== null,
)

const warningParts = computed(() => wideGrantWarningParts(props.item.request.action))
const persistenceSaid = computed(() =>
  answered.value ? grantedFor(props.item.outcome) : scope.value.persistence,
)
/**
 * In a queue, the queue's queueSent decides. Elsewhere the card sets draft.sent on click so the
 * guard holds at once, even on its own fallback draft; the store also sets it on the record so it
 * survives a re-fold.
 */
const sent = computed(() =>
  props.queueOutcomes === undefined ? draft.value.sent : props.queueSent,
)

/**
 * Answered cards collapse to their summary line; the expanded body is the same markup as the
 * pending card. Pending cards cannot collapse. Kept on the draft so a re-fold does not re-collapse
 * a card the reader opened.
 */
const open = computed(() => draft.value.open)

/**
 * aria-controls is bound only while open, because the body is v-if and absent when collapsed;
 * aria-expanded is always bound.
 */
const bodyId = `permission-body-${useId()}`
const wideWarningId = `${bodyId}-wide-warning`

/**
 * No outcome reads "Not answered", including a card settled by teardown with only a note: it was
 * neither allowed nor refused.
 */
const verdict = computed(() => {
  const outcome = props.item.outcome
  if (!outcome) return 'Not answered'
  if (outcome === 'allow' && serversAsk.value?.opensALink === true) return 'You said you opened it'
  if (outcome === 'allow' && serversAsk.value !== undefined) return 'Allowed'
  if (outcome === 'allow' && mcpCall.value !== undefined) return ALLOWED_ONCE
  return {
    allow: 'Approved',
    allow_for_session: 'Allowed for this conversation',
    // Names the tool so the transcript tells this grant apart from allow_for_session; on Codex's
    // MCP card it says the plain words.
    allow_all_for_session:
      mcpCall.value === undefined
        ? `Allowed every ${props.item.request.action} call for this conversation`
        : 'Allowed for this conversation',
    allow_always: 'Always allowed, beyond this conversation',
    deny: 'Denied',
    cancel: 'Cancelled',
  }[outcome]
})

/** Shown only when an outcome exists: a card settled by teardown has no answerer to name. */
const answeredBy = computed(() =>
  props.item.outcome === null ? null : whoAnsweredIt(props.item.by),
)

/**
 * Approvals green, refusals red, otherwise neither; drives the border and verdict colour, with
 * the verdict word beside it.
 */
const tone = computed(() => {
  switch (props.item.outcome) {
    case 'allow':
    case 'allow_for_session':
    case 'allow_all_for_session':
    case 'allow_always':
      return 'approved'
    case 'deny':
    case 'cancel':
      return 'refused'
    default:
      return 'unanswered'
  }
})

/**
 * The action, then the detail's first line clipped to 72 characters, so a multi-line command
 * does not reflow the summary line; "…" says that more follows. Codex names a command by the
 * command itself, so when the action's first line is the detail's, it is said once. A command given
 * to a shell is said without the shell, whose path alone can fill the line; the opened card has the
 * whole of it.
 */
const what = computed(() => {
  const { action, detail, shellCommand } = props.item.request
  const firstLine = (text: string): string => text.split('\n')[0]?.trim() ?? ''
  const whole = (shellCommand ?? detail).trim()
  const head = firstLine(whole)
  const clipped = head.length > 72 ? `${head.slice(0, 71)}…` : head === whole ? head : `${head} …`
  const named = firstLine(action) === firstLine(detail) ? '' : action
  return [named, clipped].filter(Boolean).join(' · ')
})

/**
 * Ticks once a second only while pending, so settled cards in a long conversation do not
 * re-render every second.
 */
const now = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
function stopTicking(): void {
  if (ticker === null) return
  clearInterval(ticker)
  ticker = null
}
watchEffect(() => {
  if (answered.value) stopTicking()
  else ticker ??= setInterval(() => (now.value = Date.now()), 1000)
})
onScopeDispose(stopTicking)
const waiting = computed(() => {
  if (answered.value || props.item.at === undefined) return null
  const seconds = Math.max(0, Math.round((now.value - props.item.at) / 1000))
  return seconds < 60 ? `waiting ${seconds}s` : `waiting ${Math.round(seconds / 60)}m`
})

function saysOf(outcome: PermissionOutcome): string {
  const server = serversAskOf(props.item.request)
  const stopsNothing = outcome === 'cancel' && props.item.request.cancelStopsNothing === true
  if (server !== undefined) {
    return whatThisAnswerDoes({
      kind: 'permission',
      label: labelOf(outcome),
      decision: permissionDecisionFor(outcome),
      server,
      ...(stopsNothing ? { stopsNothing: true as const } : {}),
    })
  }
  if (stopsNothing) {
    return whatThisAnswerDoes({
      kind: 'permission',
      label: labelOf(outcome),
      decision: permissionDecisionFor('cancel'),
      stopsNothing: true,
    })
  }
  if (outcome === 'allow_all_for_session' && mcpCall.value !== undefined) {
    return mcpToolGrantDoes(mcpCall.value)
  }
  const covers = outcome === 'allow_for_session' ? conversationGrantCovers(scope.value) : null
  const kept = outcome === 'allow_always' ? keeps.value : null
  if (covers !== null || kept !== null) {
    return whatThisAnswerDoes({
      kind: 'permission',
      label: LABELS[outcome],
      decision: permissionDecisionFor(outcome),
      ...(covers === null ? {} : { covers }),
      ...(kept === null ? {} : { keeps: kept }),
    })
  }
  return whatThisAnswerDoes({
    kind: 'permission',
    label: LABELS[outcome],
    decision: permissionDecisionFor(outcome),
  })
}

/** An answer pressed here that did not go says why in view; one pressed elsewhere moves nothing. */
let pressedHere = false
const refusal = ref<HTMLElement | null>(null)
watch(
  sent,
  (onItsWay) => {
    if (onItsWay || !pressedHere) return
    pressedHere = false
    refusal.value?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

function decide(outcome: PermissionOutcome): void {
  if (sent.value || !offeredHere(outcome)) return
  pressedHere = true
  if (props.queueOutcomes === undefined) draft.value.sent = true
  // Built by permissionDecisionFor so the payload is a fresh plain object; Electron cannot
  // structured-clone a Vue Proxy.
  emit('decide', props.item.request.id, permissionDecisionFor(outcome))
}
</script>

<template>
  <!-- `data-outcome` is a style hook (it drives the spine and verdict colours below); `data-open` is
       a TEST one. No CSS reads `data-open` and none should: the fold is the `v-if` on the body, and it
       is announced by `aria-expanded`, not by an attribute. -->
  <article
    class="permission-card"
    :class="{ settled: answered, compact, 'stack-answers': stackAnswers }"
    data-cy="permission-card"
    :data-request-id="item.request.id"
    :data-outcome="answered ? tone : null"
    :data-open="answered ? open : null"
  >
    <!-- The whole of an answered card, until you ask for more. It carries what still matters —
         what was decided, what it was about, and when — and it is the element that says this card
         is settled, so nothing has to look inside the fold to know that. -->
    <button
      v-if="answered"
      class="settled-line"
      type="button"
      :aria-expanded="open"
      :aria-controls="open ? bodyId : undefined"
      data-cy="permission-answered"
      @click="draft.open = !draft.open"
    >
      <span class="frozen-pulse still"></span>
      <strong class="verdict" data-cy="permission-verdict">{{ verdict }}</strong>
      <span class="what" data-cy="permission-what">{{ what }}</span>
      <!-- 🔴 **Who answered it** (503). ⛔ Present only where a decision exists; a card a teardown
           settled was answered by nobody at all, which is neither of the two things this line can
           say. The words come from the shared vocabulary and never from this file. -->
      <span v-if="answeredBy" class="who" data-cy="permission-answered-by">{{ answeredBy }}</span>
      <span v-if="item.note" class="note" data-cy="permission-note">{{ item.note }}</span>
      <CardTime :at="clockTime(item.at)" :title="fullTime(item.at)" />
      <svg class="icon bb-chevron" :class="{ open }"><use href="#i-chevron" /></svg>
    </button>

    <div v-if="!answered && !compact" class="permission-top">
      <span class="frozen-pulse"></span>
      <strong>Frozen until you answer</strong>
      <!-- 🔴 **737 · `730` F-9** — a server's own card is the server asking (`MCP server`), never
           *command*; every other card keeps its kind. -->
      <span v-if="serversAsk" class="kind">{{ MCP_SERVER_KIND }}</span>
      <span v-else class="kind">{{ mcpCall ? MCP_TOOL_KIND : item.request.kind }}</span>
      <span class="time" :title="fullTime(item.at)">{{ waiting ?? clockTime(item.at) }}</span>
    </div>

    <div v-if="!answered || open" :id="bodyId" class="permission-body">
      <div data-cy="permission-action">
        <MarkdownWords :text="item.request.action" :paths="props.paths" />
      </div>
      <!-- The provider's own sentence, when it sends one (071). ABOVE the disclosure and never
           instead of it: "Claude wants to read foo.txt" is a readable summary of a request, and what
           Allow authorizes is the block below. -->
      <div v-if="item.request.summary" class="request-summary" data-cy="permission-summary">
        <MarkdownWords :text="item.request.summary" :paths="props.paths" />
      </div>
      <!-- 🔴 725 · R44 — what the model wrote about this command, under its agent's name: beside
           the disclosure, never in it (181). -->
      <MarkdownWords
        v-if="agentSays"
        class="request-summary"
        data-cy="permission-agent-reason"
        :text="agentSays"
        :paths="props.paths"
      />
      <!-- ⚑ The server's link, copied in one press: open it in your browser, then answer here. -->
      <p
        v-if="serverLink && !answered && offeredHere('allow')"
        class="request-summary server-link"
        data-cy="permission-server-link"
      >
        <CopyButton
          :text="serverLink"
          copied="Copied. Open it in your browser, then answer here."
          refused="Couldn’t copy it. Select the link in the text below instead."
          data-cy="permission-copy-link"
        />
      </p>
      <!-- 🔴 730 · R80 — who asks, and the server, the tool and the parameters, as Codex named
           them: beside the disclosure, never instead of it (the block below is the whole call). -->
      <div v-if="mcpCall" class="mcp-call" data-cy="permission-mcp-call">
        <p class="request-summary" data-cy="permission-mcp-asker">
          {{ mcpToolAsker(provider ?? null) }}
        </p>
        <dl class="mcp-facts">
          <dt>server</dt>
          <dd data-cy="permission-mcp-server">{{ mcpCall.server }}</dd>
          <template v-if="mcpCall.tool">
            <dt>tool</dt>
            <dd data-cy="permission-mcp-tool">{{ mcpCall.tool }}</dd>
          </template>
          <template v-for="(parameter, index) in mcpCall.parameters" :key="index">
            <dt data-cy="permission-mcp-parameter-name">{{ parameter.name }}</dt>
            <dd data-cy="permission-mcp-parameter-value">{{ parameter.value }}</dd>
          </template>
        </dl>
        <!-- ⚠️ **730 review · the tail is only true of a block that was not cut itself**: a
             parameter too long to list is what makes the call long enough for `detailOmitted`. -->
        <p
          v-if="mcpCall.parametersOmitted"
          class="detail-omitted"
          data-cy="permission-mcp-parameters-omitted"
        >
          ⚠️ {{ mcpCall.parametersOmitted.toLocaleString() }} more
          {{ mcpCall.parametersOmitted === 1 ? 'parameter' : 'parameters' }} not listed.
          {{
            item.request.detailOmitted ? 'The call below is also cut.' : 'The whole call is below.'
          }}
        </p>
      </div>
      <!-- ⚠️ This is the disclosure, and it now shows the WHOLE of what Allow runs (071, from 069
           finding 1). It used to be handed a string already cut to 200 characters — no ellipsis, no
           way to see the rest — while Allow returned for the untruncated input: a benign prefix
           padded to the boundary and `; curl … | sh` after it. It scrolls rather than truncates, and
           a request past the transport ceiling says so on the line below, in the card's own chrome,
           where a model cannot forge the marker into its own command text. -->
      <div
        class="command-block"
        data-cy="permission-detail"
        :tabindex="compact ? 0 : undefined"
        @click="paths.clicked"
      >
        <PathsInText :text="item.request.detail" :found="paths" />
      </div>
      <p
        v-if="item.request.detailOmitted"
        class="detail-omitted"
        data-cy="permission-detail-omitted"
      >
        ⚠️ {{ item.request.detailOmitted.toLocaleString() }} more characters not shown. Approving
        allows the whole request.
      </p>
      <PathFailure :why="paths.failure.value" />

      <!-- The whole scope, as the provider stated it. A card that showed only the command would be
           hiding what approving it actually grants. -->
      <dl class="scope" @click="paths.clicked">
        <template v-if="scope.cwd">
          <dt>cwd</dt>
          <dd><PathsInText :text="scope.cwd" :found="paths" /></dd>
        </template>
        <template v-if="scope.paths.length > 0">
          <dt>paths</dt>
          <dd>
            <div v-for="path in scope.paths" :key="path">
              <PathsInText :text="path" :found="paths" />
            </div>
          </dd>
        </template>
        <template v-if="scope.networkHosts.length > 0">
          <dt>network</dt>
          <dd>{{ scope.networkHosts.join(', ') }}</dd>
        </template>
        <!-- ⚑ 739 · the offer's own persistence: since `739` every button it summarises is drawn
             (`736` drew only what it drew until *Always allow* was). 🔴 743 · `739` F-7 — on a
             settled card, what the ANSWER granted (`persistenceSaid`). -->
        <dt>persistence</dt>
        <dd data-cy="permission-persistence">{{ persistenceSaid }}</dd>
        <!-- 🔴 736 · R94 — what the conversation grant installs, which can be far wider than this
             action (an edit's is every edit): the rules the button sends, in words.
             🔴 743 · `739` F-7's sibling — on a settled card only where that grant was the answer,
             as the `kept grant` row below: a card answered anything else installed no such rule. -->
        <template
          v-if="grantCovers !== null && (!answered || item.outcome === 'allow_for_session')"
        >
          <dt>conversation grant</dt>
          <dd data-cy="permission-grant-covers">{{ grantCovers }}</dd>
        </template>
        <!-- 🔴 739 · `736` F-1 — what *Always allow* keeps beyond this conversation, and where: the
             file the request names, verbatim. -->
        <!-- ⚑ 739 review — on a settled card only where *Always allow* was the answer: a card answered
             anything else kept nothing, and its expanded body is where a person checks what they
             agreed to. -->
        <template v-if="keptSaid !== null && (!answered || item.outcome === 'allow_always')">
          <dt>kept grant</dt>
          <dd data-cy="permission-always-keeps">{{ keptSaid }}</dd>
        </template>
        <template v-if="scope.grantRoot">
          <dt>grant root</dt>
          <dd>{{ scope.grantRoot }}</dd>
        </template>
        <template v-if="scope.amendments.length > 0 && !keptRuleSaid">
          <!-- ⛔ 697: its old heading said the card APPLIED these — false. The provider proposed
               them, and no answer drawn on this card applies one. -->
          <dt>proposed, not applied here</dt>
          <dd>
            <div v-for="amendment in scope.amendments" :key="amendment.kind + amendment.detail">
              {{ amendment.kind }}: {{ amendment.detail }}
            </div>
          </dd>
        </template>
        <!-- 🔴 739 · on a card whose *Always allow* keeps Codex's own prefix rule, that answer is the
             one that applies a rule for future commands — the one its `kept grant` names, echoed as
             Codex offered it (not rebuilt from this proposal). A network proposal no answer here
             applies. -->
        <template v-if="scope.amendments.length > 0 && keptRuleSaid">
          <dt>proposed</dt>
          <dd>
            <div
              v-for="amendment in scope.amendments"
              :key="amendment.kind + amendment.detail"
              data-cy="permission-proposed"
            >
              {{ amendment.kind }}: {{ amendment.detail }} —
              {{
                amendment.kind === 'exec'
                  ? `only ${ALWAYS_ALLOW} keeps a rule here, the one under “kept grant”`
                  : 'not applied by any answer here'
              }}
            </div>
          </dd>
        </template>
      </dl>

      <p v-if="scope.underDisclosed" class="warn" data-cy="permission-under-disclosed">
        Approval covers more than shown.
        <template v-if="compact && !cannotAllow">Open it before you allow it.</template>
      </p>

      <p
        v-if="!answered && item.refused"
        ref="refusal"
        class="refused"
        data-cy="permission-refused"
      >
        {{ item.refused }}
      </p>

      <!-- No repeat of the verdict down here: the summary line above states it and stays visible
           while this is open, so a second copy would only be another thing to keep in agreement. -->
      <!-- 🔴 **Every button says what it does** (482, HO-030 §2). ⛔ *Cancel turn* was one word
           that happened to be right about SCOPE and silent about everything else, and four buttons
           beside it said nothing at all — *"an inconsistent explanation is worse than a
           uniformly absent one"*. ⚠️ **The label is not replaced:** the word is what you press and
           the line is what happens, and the line carries a clause the word cannot ("and this
           request is refused"). -->
      <!-- ⚑ **D-017b · read-only where another window, or none, holds the conversation** — what
           would answer it is said, and where no window holds it, the press that takes it here. -->
      <AnswerElsewhere
        v-if="answeredElsewhere"
        :taken-by="takenWithoutThisWindow!"
        cy="permission"
        @take-it-over="emit('takeItOver')"
      />
      <div
        v-else-if="!answered && showOffer"
        class="permission-actions"
        :class="{ stacked: stackAnswers }"
      >
        <!-- 🔴 **695 · R36 — the provider's own marks, said where the missing button would be.**
             The offer already obeys them; these explain an order and an absence. -->
        <p v-if="marksSay.grantWithheld" class="after" data-cy="permission-grant-withheld">
          {{ marksSay.grantWithheld }}
        </p>
        <p v-if="marksSay.defaultIsNo" class="after" data-cy="permission-default-no">
          {{ marksSay.defaultIsNo }}
        </p>
        <!-- 🔴 **700 · `695` F-f — and the provider's own words**, quoted after the lines that say
             what the marks did: its reason for a mark, or (725, R73) its rule. -->
        <p v-if="marksSay.providerReason" class="after" data-cy="permission-provider-reason">
          {{ marksSay.providerReason }}
        </p>
        <button
          v-for="outcome in offered"
          :key="outcome"
          class="btn"
          :class="{
            approve: outcomeAllows(outcome) && offer.primary === 'allows' && !keptBeyond(outcome),
            'approve-quiet':
              outcomeAllows(outcome) && (offer.primary === 'refuses' || keptBeyond(outcome)),
            deny: !outcomeAllows(outcome),
            'refuse-first': !outcomeAllows(outcome) && offer.primary === 'refuses',
          }"
          type="button"
          :disabled="sent"
          :data-permission-decision="outcome"
          :data-cy="`permission-${outcome}`"
          @click="decide(outcome)"
        >
          <span class="btn-word">
            <svg class="icon">
              <use :href="outcome === 'deny' || outcome === 'cancel' ? '#i-x' : '#i-play'" />
            </svg>
            <strong>{{ labelOf(outcome) }}</strong>
          </span>
          <small :data-cy="`permission-does-${outcome}`">{{ saysOf(outcome) }}</small>
        </button>
        <!-- 🔴 **Why there is no way to allow this** (487) — see `cannotAllow` in the script
             block for what this replaced and why that argument is not written here. -->
        <span
          v-if="cannotAllow"
          class="warn"
          data-cy="permission-cannot-allow"
          :data-why="cannotAllow.why"
        >
          {{ cannotAllow.says }}
        </span>
        <!-- Waiting on you's way to the conversation, on the same line as the answers. -->
        <slot name="door" />
      </div>
      <div
        v-if="$slots.door && (answered || answeredElsewhere || !showOffer)"
        class="permission-actions"
      >
        <slot name="door" />
      </div>

      <!-- The WHOLESALE grant (058), below the row and never in it.
           Until `736`, 031 offered "Approve for session" only where a card fully described its own
           effect, and refused it for an opaque tool because the grant would then cover things the
           card never showed (that button now grants the rule the provider suggests, said below the
           scope). That left the tool with the worst approval fatigue as the only one offered no
           relief at all. This is the honest version of the grant it was refused: it really does
           cover every future call, so it says so, and it is the one thing on this card that
           explains itself before you can press it.
           Set apart deliberately — its own block, its own warning, and NOT the filled primary
           style the approve buttons carry, so nothing about it reads as the expected next click. -->
      <div
        v-if="!answered && !answeredElsewhere && wide && offeredHere(wide.outcome)"
        class="wide-grant"
        :class="{ 'answer-sent': sent }"
      >
        <!-- 🔴 730 · R80 — Codex's MCP grant covers the tool, whatever it is given, and ends with
             the conversation (measured, `723`). -->
        <p v-if="mcpCall" :id="wideWarningId" class="warn" data-cy="permission-wide-warning">
          {{ mcpToolGrantCovers(mcpCall) }}
        </p>
        <!-- 🔴 743 · `739` F-8 — the words on its button, in the parts of the sentence *Waiting on you* and
             the person's queue draw whole (its reach in bold, 058). ⚠️ A template comment is rendered:
             the old words are not quoted here. -->
        <p v-else :id="wideWarningId" class="warn" data-cy="permission-wide-warning">
          {{ warningParts.lead }}<strong>{{ warningParts.reach }}</strong
          >{{ warningParts.rest }}
        </p>
        <button
          class="btn wide"
          type="button"
          :disabled="sent"
          :aria-describedby="wideWarningId"
          :data-permission-decision="wide.outcome"
          :data-cy="`permission-${wide.outcome}`"
          @click="decide(wide.outcome)"
        >
          <span class="btn-word">
            <svg class="icon"><use href="#i-play" /></svg>
            <strong>{{ wide.label }}</strong>
          </span>
          <!-- ⛔ **The widest button on the card is not the one to leave silent** (482). The
               warning above says what the GRANT covers; this says what the PRESS does, and both
               are drawn because they are different claims. -->
          <small :data-cy="`permission-does-${wide.outcome}`">{{ saysOf(wide.outcome) }}</small>
        </button>
      </div>
    </div>
  </article>
</template>

<style scoped src="./PermissionCard.css"></style>
