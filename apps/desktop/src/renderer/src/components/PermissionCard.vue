<script setup lang="ts">
import {
  computed,
  onScopeDispose,
  reactive,
  ref,
  useId,
  useTemplateRef,
  watch,
  watchEffect,
} from 'vue'
import type { PermissionDecision, Provider } from '../../../shared/runtime-ipc'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { asItIsSent, nothingUnseen } from '../lib/text-as-it-is-sent'
import {
  ALWAYS_ALLOW,
  MCP_SERVER_KIND,
  THE_AGENT,
  inTheAgentsWords,
  noWayToAllow,
  outcomeAllows,
  permissionDecisionFor,
  conversationGrantSaid,
  keptGrantOf,
  keptGrantSaid,
  permissionOffer,
  standsApart,
  whatTheMarksSay,
  grantedFor,
} from '../lib/permission-offer'
import {
  answerLabel,
  saidOfAFile,
  TAKEN_BACK_IN_SETTINGS,
  webPageOf,
  whatAPressDoes,
  whatTheAgentWants,
  whatTheWidestCovers,
} from '../lib/permission-words'
import { serversAskOf } from '../lib/user-input-offer'
import CardTime from './CardTime.vue'
import { whoAnsweredIt } from '../../../shared/who-did-it'
import type { RequestDraft, TakenWithoutThisWindow } from '../lib/session-record'
import type { PermissionItem, PermissionOutcome, TranscriptItem } from '../lib/transcript'
import { escaped } from '../lib/named-in-a-reply'
import { useFocusKept } from '../composables/useFocusKept'
import { usePathsIn, type PathsHere } from '../composables/useMessagePaths'
import { useRoomForAQuestion } from '../composables/useRoomForAQuestion'
import AskedFileLines from './AskedFileLines.vue'
import AnswerElsewhere from './AnswerElsewhere.vue'
import CopyButton from './CopyButton.vue'
import CutText from './CutText.vue'
import PathFailure from './PathFailure.vue'
import PathsInText from './PathsInText.vue'
import MarkdownWords from './MarkdownWords.vue'

/**
 * The card offers only the decisions in the request's scope (narrowed by queueOutcomes in a queue).
 * and warns when scope.underDisclosed says approval covers more than shown.
 */
const props = defineProps<{
  item: PermissionItem & Pick<TranscriptItem, 'at'>
  /** The row it stands in is its frame, and says since when it waits. */
  bare?: boolean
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
  /** Names whose rule a provider reason quotes (whatTheMarksSay). */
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
  /** A waiting question has taken the height its page has room for. */
  fitted: []
  /** Its whole text was opened to be read, so the page stays where it is. */
  readsOn: []
}>()

const ownDraft = reactive<RequestDraft>({
  answers: new Map(),
  sent: false,
  answered: false,
  open: false,
})
const draft = computed(() => props.draft ?? ownDraft)

const scope = computed(() => props.item.request.scope)

const paths = usePathsIn(
  () => props.paths,
  () =>
    [
      props.item.request.summary ?? '',
      props.item.request.detail,
      scope.value.cwd ?? scope.value.agentFolder ?? '',
      ...scope.value.paths,
    ].map(escaped),
)

/** Set on the card raised before an MCP tool runs; its parameters, title and warning come from it. */
const mcpCall = computed(() => props.item.request.mcpToolCall)

/** Set when an MCP server itself asks the person (mcpServerAsks). */
const serversAsk = computed(() => serversAskOf(props.item.request))

/** The link an MCP server asks the person to open, as the server sent it. */
const serverLink = computed(() => props.item.request.mcpServerAsks?.url || null)

/** What the agent wants, in plain words; null where only the provider's own words are sure. */
const wants = computed(() => whatTheAgentWants(props.item.request, props.ownAgent ?? null))
/** The plugin says what its tool does, so the provider's own sentence adds nothing. */
const inPluginsWords = computed(() => props.item.request.wantsTo !== undefined)
/** The title has words for the tool, the plugin's or the readable form of its name. */
const inPlainWords = computed(
  () => inPluginsWords.value || props.item.request.toolSaid !== undefined,
)
/** The provider's own name for what runs, where the title says it in plain words. */
const ownTool = computed(() => {
  const { action, detail, mcpToolCall } = props.item.request
  if (inPlainWords.value) return action
  return wants.value === null || mcpToolCall !== undefined || action === detail ? null : action
})
const labelOf = (outcome: PermissionOutcome) => answerLabel(outcome, props.item.request)
const saysOf = (outcome: PermissionOutcome) =>
  whatAPressDoes(outcome, props.item.request, props.ownAgent ?? null, props.provider ?? null)

const webPage = computed(() => webPageOf(props.item.request))

/** The files it wants to change, where the provider sent more than their names. */
const files = computed(() => props.item.request.fileChanges ?? [])
/** The one file the question is about; several stand by their lines. */
const oneFile = computed(() => (files.value.length === 1 ? files.value[0]! : null))
/** A file written whole is read as a text; any other change by its lines. */
const wholeFile = computed(() => {
  const { status, lines } = oneFile.value ?? {}
  if (status === undefined || !lines) return null
  if (!['added', 'replaced', 'touched'].includes(status)) return null
  const unmarked = lines.split('\n').map((line) => line.slice(1))
  return unmarked.join('\n')
})
const notShown = computed(() =>
  files.value.reduce(
    (sum, { linesOmitted = 0 }) => sum + linesOmitted,
    props.item.request.detailOmitted ?? 0,
  ),
)

/** Longer than this, or of several lines, a parameter is the question's text and not a row above it. */
const A_SHORT_VALUE = 90
/** The command, or the call as the provider sent it, with nothing in it unseen. */
const wholeCall = computed(() => {
  const { asks, detail, mcpToolCall } = props.item.request
  return asks === 'run-a-command' ? nothingUnseen(detail) : asItIsSent(detail, mcpToolCall?.tool)
})
/** More rows than this would push the answers away. */
const A_FEW_ROWS = 4
/**
 * What approving allows, above the answers and whole: a tool's parameters as rows with the one long
 * value as the text, or where that isn't surely the whole call, the call as the provider sent it.
 */
const disclosed = computed(() => {
  const { mcpToolCall } = props.item.request
  if (webPage.value !== null)
    return {
      rows: [{ name: 'address', value: nothingUnseen(webPage.value.address) }],
      text: nothingUnseen(webPage.value.question) || null,
    }
  if (oneFile.value !== null)
    return {
      rows: [
        ...(oneFile.value.oldPath ? [{ name: 'from', value: oneFile.value.oldPath }] : []),
        { name: 'file', value: oneFile.value.path },
      ].map(({ name, value }) => ({ name, value: nothingUnseen(value) })),
      text: wholeFile.value === null ? null : nothingUnseen(wholeFile.value),
    }
  if (files.value.length > 0) return { rows: [], text: null }
  if (mcpToolCall === undefined) {
    const { action, detail } = props.item.request
    return { rows: [], text: inPlainWords.value && detail === action ? null : wholeCall.value }
  }
  const { parameters, listsTheWholeCall } = mcpToolCall
  const isLong = ({ value }: { value: string }) =>
    value.length > A_SHORT_VALUE || /[\r\n]/.test(value)
  const long = parameters.filter(isLong)
  const rows = parameters.filter((one) => !isLong(one))
  if (listsTheWholeCall !== true || long.length > 1 || rows.length > A_FEW_ROWS)
    return { rows: [], text: wholeCall.value }
  return {
    rows: rows.map(({ name, value }) => ({ name, value: nothingUnseen(value) })),
    name: long[0]?.name,
    text: long[0] ? nothingUnseen(long[0].value) : null,
  }
})
/** A plugin's tool called with nothing: its title says it all. */
const callSaysNothing = computed(
  () => inPlainWords.value && !answered.value && disclosed.value.rows.length === 0,
)
/** The hosts a request names; an address says its own. */
const hosts = computed(() => (webPage.value === null ? scope.value.networkHosts : []))
/** The paths a request names that its text doesn't. */
const otherPaths = computed(() =>
  scope.value.paths.filter((path) => !props.item.request.detail.includes(path)),
)
/**
 * The folder a command runs in, or where the provider doesn't say it, and for a file, the agent's
 * own. For a server's tool or a web page it is a detail, and files stand there with their paths.
 */
const folder = computed(() => {
  const { asks, kind, mcpToolCall } = props.item.request
  if (mcpToolCall !== undefined || asks === 'read-a-web-page' || files.value.length > 0) return null
  const { cwd, agentFolder } = scope.value
  const runs = asks === undefined ? kind !== 'file' : asks === 'run-a-command'
  const itsOwn = agentFolder ?? (runs ? undefined : cwd)
  if (itsOwn) return { says: `${props.ownAgent ?? THE_AGENT}’s folder:`, path: itsOwn }
  return cwd ? { says: 'In', path: cwd } : null
})

const card = useTemplateRef<HTMLElement>('card')
const cutText = useTemplateRef<InstanceType<typeof CutText>>('cutText')
const { short, lines } = useRoomForAQuestion(
  card,
  () => cutText.value?.box,
  () => props.bare,
  () => emit('fitted'),
)
const moreAnswers = ref(false)

/**
 * The answers and their order come from permissionOffer, which attention.ts also calls, so the card
 * and Waiting on you draw the same buttons.
 */
const offer = computed(() => permissionOffer(scope.value.availableDecisions, props.item.request))

/** In a queue, only the outcomes the queue can send are drawn; elsewhere the whole row is. */
const offeredHere = (outcome: PermissionOutcome): boolean =>
  props.queueOutcomes?.includes(outcome) ?? true
const offered = computed(() => offer.value.row.filter(offeredHere))
const showOffer = computed(
  () => props.queueOutcomes === undefined || props.queueOutcomes.length > 0,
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
 * Why nothing here allows the request, in the adapter's noPositiveBecause words, from noWayToAllow,
 * which attention.ts also uses.
 */
const cannotAllow = computed(() => noWayToAllow(scope.value.noPositiveBecause, offer.value))
/** What allow_for_session's rule covers, in words; null when the row does not offer it. */
const grantCovers = computed(() =>
  offer.value.row.includes('allow_for_session') ? conversationGrantSaid(scope.value) : null,
)
/** What Always allow keeps and where; null when the request does not offer it. */
const keptSaid = computed(() => keptGrantSaid(keptGrantOf(scope.value)))
/** Beyond the plain yes and no, which always show; the only way to allow isn't one of them. */
const isWider = (outcome: PermissionOutcome): boolean =>
  outcome !== 'deny' &&
  outcome !== 'allow' &&
  (outcome === 'cancel' || offered.value.includes('allow'))
const hasWider = computed(() => offered.value.some(isWider))
/** The wider answers and Details wait behind More answers where there is little room. */
const folded = computed(
  () => !answered.value && short.value && hasWider.value && !moreAnswers.value,
)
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
// A refused answer gives its buttons back, and the focus with them.
useFocusKept(() => sent.value === true)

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

/**
 * No outcome reads "Not answered", including a card settled by teardown with only a note: it was
 * neither allowed nor refused.
 */
const verdict = computed(() => {
  const outcome = props.item.outcome
  if (!outcome) return 'Not answered'
  if (outcome === 'allow' && serversAsk.value?.opensALink === true) return 'You said you opened it'
  if (outcome === 'allow' && serversAsk.value !== undefined) return 'Allowed'
  return {
    allow: 'Approved',
    allow_for_session: 'Allowed for this conversation',
    // Names the tool so the transcript tells this grant apart from allow_for_session; on Codex's
    // MCP card it says the plain words.
    allow_all_for_session:
      mcpCall.value === undefined
        ? `Allowed for this conversation: ${whatTheWidestCovers(props.item.request)}`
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
  const { action, detail, shellCommand, toolSaid } = props.item.request
  const firstLine = (text: string): string => text.split('\n')[0]?.trim() ?? ''
  const whole = toolSaid !== undefined && detail === action ? '' : (shellCommand ?? detail).trim()
  const head = firstLine(whole)
  const clipped = head.length > 72 ? `${head.slice(0, 71)}…` : head === whole ? head : `${head} …`
  const named = toolSaid ?? (firstLine(action) === firstLine(detail) ? '' : action)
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

/** An answer pressed here that did not go says why in view; one pressed elsewhere moves nothing. */
let pressedHere = false
// Answered from the keyboard, the card's buttons go with the focus on them: it carries on from the
// line the card folds to.
const settledLine = ref<HTMLButtonElement | null>(null)
let pressedByKeys = false
function pressedBy(keys: boolean): void {
  pressedByKeys = keys
}
watch(
  answered,
  (now) => {
    if (!now || !pressedByKeys) return
    const at = document.activeElement
    if (at === null || at === document.body) settledLine.value?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)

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
    ref="card"
    class="permission-card"
    :class="{ settled: answered, bare }"
    data-cy="permission-card"
    :aria-label="`Approval · ${ownAgent ?? THE_AGENT} · ${answered ? verdict : sent ? 'answer sent' : 'Needs your answer'}`"
    :data-request-id="item.request.id"
    :data-outcome="answered ? tone : null"
    :data-open="answered ? open : null"
    @keydown="pressedBy(true)"
    @pointerdown="pressedBy(false)"
  >
    <!-- The whole of an answered card, until you ask for more. It carries what still matters —
         what was decided, what it was about, and when — and it is the element that says this card
         is settled, so nothing has to look inside the fold to know that. -->
    <button
      v-if="answered"
      ref="settledLine"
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

    <div v-if="!answered" class="permission-top" data-cy="permission-top">
      <span class="frozen-pulse"></span>
      <strong data-cy="permission-wants">{{ wants ?? 'Frozen until you answer' }}</strong>
      <span v-if="serversAsk" class="kind">{{ MCP_SERVER_KIND }}</span>
      <span v-if="!bare" class="time" :title="fullTime(item.at)">{{
        waiting ?? clockTime(item.at)
      }}</span>
    </div>

    <div v-if="!answered || open" :id="bodyId" class="permission-body">
      <div v-if="answered || wants === null" data-cy="permission-action">
        <MarkdownWords :text="item.request.action" :paths="props.paths" />
      </div>
      <!-- The provider's own sentence, when it sends one (071). ABOVE the disclosure and never
           instead of it: "Claude wants to read foo.txt" is a readable summary of a request, and what
           Allow authorizes is the block below. -->
      <div
        v-if="item.request.summary && !inPluginsWords"
        class="request-summary"
        data-cy="permission-summary"
      >
        <MarkdownWords :text="item.request.summary" :paths="props.paths" />
      </div>
      <!-- 🔴 725 · R44 — what the model wrote about this command, under its agent's name: beside
           the disclosure, never in it (181). -->
      <MarkdownWords
        v-if="agentSays"
        class="agent-says"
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
      <dl
        v-if="(mcpCall && !callSaysNothing) || webPage || oneFile"
        class="mcp-facts"
        :data-cy="
          mcpCall ? 'permission-mcp-call' : webPage ? 'permission-web-page' : 'permission-one-file'
        "
      >
        <template v-if="mcpCall && answered">
          <dt>server</dt>
          <dd data-cy="permission-mcp-server">{{ mcpCall.server }}</dd>
        </template>
        <template v-if="mcpCall?.tool && !inPlainWords">
          <dt>tool</dt>
          <dd data-cy="permission-mcp-tool">{{ mcpCall.tool }}</dd>
        </template>
        <template v-for="(parameter, index) in disclosed.rows" :key="index">
          <dt data-cy="permission-mcp-parameter-name">{{ parameter.name }}</dt>
          <dd data-cy="permission-mcp-parameter-value" @click="paths.clicked">
            <PathsInText v-if="oneFile" :text="parameter.value" :found="paths" />
            <template v-else>{{ parameter.value }}</template>
          </dd>
        </template>
      </dl>
      <p v-if="oneFile && saidOfAFile(oneFile)" class="in-folder" data-cy="permission-file-says">
        {{ saidOfAFile(oneFile) }}
      </p>
      <!-- The whole of what approving allows (071): what doesn't fit is counted, never left unsaid. -->
      <p v-if="disclosed.name" class="text-name" data-cy="permission-text-name">
        {{ disclosed.name }}
      </p>
      <CutText
        v-if="disclosed.text !== null"
        ref="cutText"
        :text="disclosed.text"
        :found="paths"
        :lines="lines"
        @click="paths.clicked"
        @opened="emit('readsOn')"
      />
      <CutText
        v-else-if="files.length > 1 || oneFile?.lines"
        ref="cutText"
        :lines="lines"
        @opened="emit('readsOn')"
      >
        <AskedFileLines :files="files" />
      </CutText>
      <p v-if="notShown > 0" class="detail-omitted" data-cy="permission-detail-omitted">
        ⚠️ {{ notShown.toLocaleString() }} more characters not shown. Approving allows the whole
        request.
      </p>
      <PathFailure :why="paths.failure.value" />

      <dl
        v-if="otherPaths.length > 0 || hosts.length > 0 || scope.grantRoot"
        class="scope"
        @click="paths.clicked"
      >
        <template v-if="otherPaths.length > 0">
          <dt>paths</dt>
          <dd>
            <div v-for="path in otherPaths" :key="path">
              <PathsInText :text="path" :found="paths" />
            </div>
          </dd>
        </template>
        <template v-if="hosts.length > 0">
          <dt>network</dt>
          <dd>{{ hosts.join(', ') }}</dd>
        </template>
        <template v-if="scope.grantRoot">
          <dt>grant root</dt>
          <dd>{{ scope.grantRoot }}</dd>
        </template>
      </dl>
      <p v-if="folder" class="in-folder" data-cy="permission-folder" @click="paths.clicked">
        {{ folder.says }} <PathsInText :text="folder.path" :found="paths" />
      </p>

      <p v-if="scope.underDisclosed" class="warn" data-cy="permission-under-disclosed">
        {{
          scope.uploadsFilesTo
            ? `If you approve, files named here may be uploaded to ${scope.uploadsFilesTo}.`
            : 'Approval covers more than shown.'
        }}
      </p>

      <p
        v-if="!answered && item.refused"
        ref="refusal"
        class="refused"
        data-cy="permission-refused"
      >
        {{ item.refused }}
      </p>

      <!-- D-017b: read-only where another window, or none, holds the conversation. -->
      <AnswerElsewhere
        v-if="answeredElsewhere"
        :taken-by="takenWithoutThisWindow!"
        cy="permission"
        @take-it-over="emit('takeItOver')"
      />
      <div
        v-else-if="!answered && showOffer"
        class="permission-actions"
        :class="{ paired: offer.primary === 'allows' }"
      >
        <!-- The provider's own marks, and its reason in its own words. -->
        <p v-if="marksSay.grantWithheld" class="after" data-cy="permission-grant-withheld">
          {{ marksSay.grantWithheld }}
        </p>
        <p v-if="marksSay.defaultIsNo" class="after" data-cy="permission-default-no">
          {{ marksSay.defaultIsNo }}
        </p>
        <p v-if="marksSay.providerReason" class="after" data-cy="permission-provider-reason">
          {{ marksSay.providerReason }}
        </p>
        <button
          v-for="outcome in offered"
          v-show="!folded || !isWider(outcome)"
          :key="outcome"
          class="btn bb-says"
          :class="{
            approve: outcome === 'allow' && offer.primary === 'allows',
            'approve-quiet':
              outcomeAllows(outcome) && (offer.primary === 'refuses' || outcome !== 'allow'),
            deny: !outcomeAllows(outcome),
            'refuse-first': !outcomeAllows(outcome) && offer.primary === 'refuses',
            apart: standsApart(outcome, item.request),
          }"
          type="button"
          :disabled="sent"
          :data-permission-decision="outcome"
          :data-cy="`permission-${outcome}`"
          @click="decide(outcome)"
        >
          <span class="btn-word">
            <svg class="icon">
              <use :href="outcomeAllows(outcome) ? '#i-play' : '#i-x'" />
            </svg>
            <strong>{{ labelOf(outcome) }}</strong>
          </span>
          <small v-if="saysOf(outcome)" :data-cy="`permission-does-${outcome}`">{{
            nothingUnseen(saysOf(outcome) ?? '')
          }}</small>
          <small v-if="outcome === 'allow_always'" data-cy="permission-taken-back">{{
            TAKEN_BACK_IN_SETTINGS
          }}</small>
        </button>
        <span
          v-if="cannotAllow"
          class="warn"
          data-cy="permission-cannot-allow"
          :data-why="cannotAllow.why"
        >
          {{ cannotAllow.says }}
        </span>
        <button
          v-if="short && hasWider"
          type="button"
          class="more-answers"
          :aria-expanded="moreAnswers"
          data-cy="permission-more-answers"
          @click="moreAnswers = !moreAnswers"
        >
          <svg class="icon bb-chevron" :class="{ open: moreAnswers }" aria-hidden="true">
            <use href="#i-chevron" />
          </svg>
          {{ moreAnswers ? 'Fewer answers' : 'More answers' }}
        </button>
        <!-- Waiting on you's way to the conversation, on the same line as the answers. -->
        <slot name="door" />
      </div>
      <div
        v-if="$slots.door && (answered || answeredElsewhere || !showOffer)"
        class="permission-actions"
      >
        <slot name="door" />
      </div>

      <details v-show="!folded" class="scope-details" :open="answered" data-cy="permission-details">
        <summary>Details</summary>
        <dl class="scope" @click="paths.clicked">
          <template v-if="ownTool">
            <dt>tool</dt>
            <dd data-cy="permission-own-tool">{{ ownTool }}</dd>
          </template>
          <template v-if="ownTool && mcpCall && !answered">
            <dt>server</dt>
            <dd data-cy="permission-own-server">{{ mcpCall.server }}</dd>
          </template>
          <template v-if="scope.cwd && !folder">
            <dt>folder</dt>
            <dd><PathsInText :text="scope.cwd" :found="paths" /></dd>
          </template>
          <template v-if="(mcpCall || webPage) && disclosed.text !== wholeCall">
            <dt>whole call</dt>
            <dd class="as-sent" data-cy="permission-whole-call" v-text="wholeCall" />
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
          <template v-if="scope.amendments.length > 0 && !keptRuleSaid">
            <!-- ⛔ 697: its old heading said the card APPLIED these — false. The provider proposed
                 them, and no answer drawn on this card applies one. -->
            <dt>proposed, not applied here</dt>
            <dd>
              <div
                v-for="amendment in scope.amendments"
                :key="amendment.kind + amendment.detail"
                class="as-sent"
                v-text="nothingUnseen(`${amendment.kind}: ${amendment.detail}`)"
              />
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
      </details>
    </div>
  </article>
</template>

<style scoped src="./PermissionCard.css"></style>
