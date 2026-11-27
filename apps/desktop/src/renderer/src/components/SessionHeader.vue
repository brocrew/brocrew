<script setup lang="ts">
import ProviderLabel from './ProviderLabel.vue'
import { useProviderLabel } from '../composables/useProviderLabel'
import { useHeaderStanding } from '../composables/useHeaderStanding'
import { useHeaderTools } from '../composables/useHeaderTools'
import ConversationRow from './ConversationRow.vue'
import MarkdownWords from './MarkdownWords.vue'
import { computed, ref, watch } from 'vue'
import { theWorkThatNamesItSaid } from '../../../shared/piece-called'
import { clockTime } from '../../../shared/clock'
import { activityWords } from '../lib/agent-state'
import { fullTime } from '../lib/clock'
import { handBackOffer } from '../lib/handing-it-back'
import { basenameOf } from '../lib/paths'
import type { SessionHeaderProps } from '../lib/session-header-props'
import ConversationTitleEditor from './ConversationTitleEditor.vue'

/**
 * What this conversation is, and what it is doing right now.
 *
 * The same header serves a running conversation and a thread that has not started yet, because
 * they are the same place at two moments — `session` is null for the second, and everything that
 * would be a claim about a session that does not exist is simply absent rather than blank.
 *
 * State effective conversation settings in the header and request changes on the agent card
 * in the drawer's Open tab. Label both so a request cannot look like an applied change.
 *
 * ⚑ **D-017b · there is no End.** A conversation is never ended — a stop is not an ending, and a
 * message continues it — so the bar offers no press that would say otherwise.
 *
 * 🔴 **`578` · three facts left this bar, and one rule replaced their treatment** (`EXT-010` §1).
 *
 * ⛔ **What left, and where it went.** Model and reasoning effort left the chip and plan mode left
 * its pill; all three are the Agent panel's now, which is `EXT-010` §1.1's *"pick one"*.
 * ⚠️ **The chip keeps `provider`**, which no other surface on the conversation states.
 *
 * ⛔ **And the rule, which is `EXT-010` §2.1's rail made into a treatment:** *a state word may not
 * be styled as a control, and a control may not be styled as state.* ⚑ **So on this bar STATE IS
 * TEXT and CONTROLS ARE BOXES**, with no exceptions — `not planning`, `YOLO · …` and `Idle` were
 * three bordered, filled, 24px pills sitting in a row with three bordered, filled, 30px buttons,
 * and the PO read the row as a toolbar because it looks like one. ⚠️ **The title is neither**: it
 * is the conversation's identity, not a state and not one of the acts, and since D-016 · commit 7
 * (R4) pressing it edits it in place — so it stays drawn as the title.
 *
 * 🔴 **`§1.4` is the one thing that may not give.** *"Whether an agent is working, waiting or done
 * is the most consequential fact on this screen and it currently has the least emphasis on it."*
 * ⚑ So the standing is the only thing on this bar drawn at `--text-md`, it sits beside the title
 * rather than at the end of a queue of chips, and it is `flex: 0 0 auto` — **the acts never shrink
 * and neither does it; everything between them is what gives way.** ⛔ That is `§1.2` as well: an
 * act's word was clipped to three letters because a fixed run of pills was winning a fight the
 * layout never told it to have.
 */
const props = withDefaults(defineProps<SessionHeaderProps>(), {
  plate: true,
  drawerOpen: false,
  waiting: 0,
  defaultProvider: undefined,
  starting: false,
  tools: undefined,
  named: null,
  rename: undefined,
  archive: undefined,
  activity: null,
  lastReportAt: null,
})

const emit = defineEmits<{
  /** 523 · give this conversation back to nobody — see `handing-it-back.ts`. */
  handBack: []
  /** Open the confirmation that lists what deleting this conversation would remove. */
  delete: []

  toggleDrawer: []
  openTools: []
}>()

/**
 * 🔴 **Whether this conversation can be handed back** (523).
 *
 * ⛔ **`handBackOffer` and no second opinion.** The decision is `CreatedSession.mayHandItBack` —
 * `RuntimeHost.mayHandBack`'s own answer, carried on the hand-over — so the button a person sees and
 * the door the press goes through read one rule. ⚠️ A header that derived it from
 * `startedWithoutAWindow` and whatever it knows about ownership would be `169` §1's two spellings,
 * and the one that drifts decides whether a control is on screen.
 */
const handBack = computed(() => handBackOffer(props.session))

const { toolCount, toolsTitle } = useHeaderTools(props)

const identity = computed(() =>
  props.identity?.conversation === props.session?.sessionId ? (props.identity ?? null) : null,
)
const task = computed(() => (props.named === null ? null : theWorkThatNamesItSaid(props.named)))
const title = computed(() => {
  if (!props.session) return 'New conversation'
  return (
    identity.value?.title ??
    task.value ??
    (basenameOf(props.session.cwd) || props.session.sessionId)
  )
})

/** An archive in flight, and main's words when it refused one. */
const archiving = ref(false)
const archiveRefused = ref<string | null>(null)

async function archiveIt(): Promise<void> {
  if (props.archive === undefined || archiving.value) return
  archiving.value = true
  archiveRefused.value = null
  try {
    archiveRefused.value = await props.archive()
  } finally {
    archiving.value = false
  }
}

// A refusal is about the conversation it was pressed on, and leaves with it.
watch(
  () => props.session?.sessionId,
  () => (archiveRefused.value = null),
)

/**
 * 🔴 **Which provider this conversation runs on. One word, and since `578` only one word.**
 *
 * ⛔ **It used to be `provider · model · reasoning`, joined from rows the HOST composed** — a
 * summary of details another surface states (`EXT-010` §1.1). The model and the effort are the
 * Agent panel's run strip now.
 *
 * ⚠️ **`provider` stays because no other surface states it.** It is the one fact of the three
 * that was stated ONCE, and `101 §9` needs it on the launcher, where there is no shelf at all and
 * this is the only thing that can say which provider a new conversation would start on.
 *
 * ⛔ **{@link providerDetail} is unchanged and still carries all three** on the hover, where the
 * full row is `resume-live-smoke.mjs`' own reading of *"what the app says this conversation is
 * running"*. ⚑ A tooltip is not the strip; `EXT-010` §1.1 is about two answers a person meets in
 * one glance.
 */
const providerChip = computed(() => {
  // Not started yet: the only thing that can be said is which provider it WOULD start on, and
  // that name is handed in — naming one here would put provider knowledge in the view (072/076).
  //
  // ⚠️ **The `· not started` suffix was dropped in 103, and it is a de-duplication rather than a
  // loss.** 101 measured the launcher saying "not started" three times — this suffix, the plate's
  // own aria, and the status pill — and ruled: *"the fix de-dupes the WORD, keeps the plate."* The
  // plate is the single lifecycle signal, and the page's own "New conversation" heading says the
  // rest. What is left here is the one fact the plate cannot carry: which provider it would be.
  if (!props.session) return props.defaultProvider ?? ''
  return props.session.provider
})

/** No session yet — this bar is titling the launcher rather than a conversation (101 §9). */
const unstarted = computed(() => props.session === null)

const providerLabel = useProviderLabel()
const providerDetail = computed(() => {
  if (!props.session) return 'the provider a new conversation starts on'
  const rows = props.session.liveness.agent ?? []
  return [
    `provider: ${providerLabel(props.session.provider)}`,
    ...rows.map((r) => `${r.label}: ${r.value}`),
  ].join(' · ')
})

/**
 * A change that has been asked for and has not landed — 079 §1 #11, and the one place I kept a
 * marker up top rather than sending it wholesale to Controls.
 *
 * ⚠️ **Without it the chip silently disagrees with the control.** You pick `max` in Controls, the
 * chip goes on saying `thinking` — correctly, because the running turn IS still thinking — and the
 * bar looks like it ignored you. The marker is what makes the disagreement legible instead of
 * suspicious. It is deliberately NOT drawn in the colour of the value being requested: until the
 * next turn starts, the old one is what is true (034).
 *
 * Approvals are in here too, though 079 only named model and effort. A queued approval change is
 * the same kind of fact and the most safety-relevant of the four; leaving it as the one pending
 * thing with nowhere to show would be 074's defect — the UI stating less than it knows.
 */
/* Plan mode is the Agent panel's: this bar states none of it. */

/**
 * 🔴 **What yolo does on THIS provider, on the pill that announces it** (367, HO-011 §3.2).
 *
 * ⛔ **The differing half is DECLARED by the adapter and rendered blind here.** Indexing the
 * declared map by the provider is not the same thing as recognising one, and no provider name
 * appears here.
 *
 * ⚠️ **The pill's own words carry the half that is true of BOTH and this carries the rest.** `364`
 * measured that the two modes differ in kind — one drops an OS sandbox, the other never had one and
 * drops the card — so a title that said one thing to both would be false for at least one of them.
 *
 * ⚑ **A title, and the pill text is what actually changed.** §2 of `367` is explicit that a tooltip
 * is not a disclosure; the reach clause is IN the pill, and this is the sentence for the person who
 * hovers it after reading that clause.
 */
const yoloTitle = computed(() => {
  const session = props.session
  if (session?.approvalMode === 'ask') return "Uses the provider's approval rules."
  const status = session ? props.capabilities?.[session.provider]?.approvals : undefined
  const declared = status?.state === 'available' ? status.note : undefined
  return `Auto. This session runs commands and edits files without asking, except what the provider’s own plan mode asks while it plans, and nothing this app configures confines them. ${declared ?? ''} Change it in the drawer’s Agent tab.`.replace(
    /\s+/g,
    ' ',
  )
})

const pendingMarker = computed(() => {
  const session = props.session
  if (!session) return null
  const settings = session.settings
  const named = (pending: { value: string | undefined } | null): string | null =>
    pending === null ? null : (pending.value ?? 'provider default')

  const parts = [
    named(settings.pendingModel),
    named(settings.pendingReasoningEffort),
    settings.pendingPlanMode === null
      ? null
      : settings.pendingPlanMode
        ? 'plan mode'
        : 'plan mode off',
  ].filter((part): part is string => part !== null)

  return parts.length === 0 ? null : `${parts.join(' · ')} requested`
})

const {
  standing,
  onPurpose,
  statusLabel,
  statusDetail,
  statusTone,
  liveness,
  silentFor,
  providerSilent,
  livenessDetail,
} = useHeaderStanding(props)

/** The pill's rule: the word, and the tool's name when there is one. */
const activityText = computed(() => {
  const line = props.activity
  return line ? activityWords(line) : null
})

const reportedAt = computed(() => clockTime(props.lastReportAt ?? undefined))
const reportedAtFull = computed(() => fullTime(props.lastReportAt ?? undefined))

/** Something is waiting and the drawer is shut — the state the toggle has to shout in (079 §5). */
const urgent = computed(() => props.waiting > 0 && !props.drawerOpen)

/** The toggle's name: its action, then the waiting count the badge draws. Stable across open and
 *  shut, since the pressed state already says which. */
const panelToggleName = computed(() =>
  props.waiting > 0
    ? `Show or hide the panel, ${props.waiting} waiting on you`
    : 'Show or hide the panel',
)
</script>

<template>
  <header class="session-header" data-cy="session-header">
    <ConversationRow
      form="compact"
      id-prefix="header"
      :star-target="props.session?.sessionId"
      :row="{
        id: props.session?.sessionId ?? 'new',
        facets: props.plate && !(unstarted && props.starting) ? props.facets : null,
        plateLabel: title,
        head: 'plain',
        title,
        status: {},
      }"
      :silent-seconds="liveness?.state === 'silent' ? silentFor : undefined"
    >
      <template #title>
        <ConversationTitleEditor
          :session="props.session"
          :title="title"
          :identity="identity"
          :task="task"
          :task-title="props.named?.title ?? null"
          :open-task="props.openTask"
          :rename="props.rename"
        />
      </template>
      <template #status>
        <div v-if="!(unstarted && props.starting)" class="agent-standing" data-cy="agent-standing">
          <MarkdownWords
            v-if="!unstarted"
            compact
            class="standing-word"
            :class="statusTone"
            data-cy="session-status"
            :title="statusDetail"
            :aria-description="statusDetail"
            :tabindex="statusDetail ? 0 : undefined"
            :data-status="props.status ?? ''"
            :data-standing="standing"
            :text="!props.providerLimit ? (onPurpose?.status ?? statusLabel) : statusLabel"
            :lead="!props.providerLimit && onPurpose?.status ? `${onPurpose.lead}:` : undefined"
            :session-id="onPurpose?.conversation ?? props.session?.sessionId"
          />
        </div>
        <!-- What the agent is doing and when it last reported, at the end of the line. It takes
               the room left on the line and cuts the activity there, so the bar never grows a row. -->
        <span v-if="activityText !== null || reportedAt !== ''" class="now" data-cy="shelf-now">
          <span v-if="activityText !== null" class="now-dot"></span>
          <span
            v-if="activityText !== null"
            class="now-copy"
            data-cy="shelf-activity"
            :data-doing="props.activity?.doing ?? ''"
            :data-tone="props.activity?.tone ?? ''"
            :title="activityText"
            >{{ activityText }}</span
          >
          <span v-if="reportedAt !== ''" class="now-dot"></span>
          <span v-if="reportedAt !== ''" class="now-at" data-cy="shelf-last-report"
            >last report
            <time :datetime="String(props.lastReportAt)" :title="reportedAtFull">{{
              reportedAt
            }}</time></span
          >
        </span>
      </template>
    </ConversationRow>

    <p
      v-if="props.providerLimit?.history"
      class="provider-history"
      data-cy="provider-limit-history"
    >
      {{ props.providerLimit.history }}
    </p>

    <div class="header-spacer"></div>

    <!-- ⚑ **Everything that GIVES WAY.** ⛔ `min-width: 0` and `flex: 0 1 auto` are the whole of
         `EXT-010` §1.2's structural repair: the bar had one flat run of items, so the button a
         person reaches for shrank at the same rate as a pill nobody presses, and an act lost its
         word to three letters on a window that is not narrow. Three groups now, and the priority
         is in the flex rather than in a comment. -->
    <div class="header-state">
      <!-- One read while a launch is in flight, in place of the cluster rather than beside it (101
         §9). No Cancel up here: the slot is the composer foot, and two would be two. -->
      <!-- `role="status"` (implicit `aria-live="polite"`) because this is the only announcement a
         launch makes: the plate and chip it replaces simply vanish, and a user who is not reading
         the header would otherwise be told nothing at all. Same reason `cwd-refusal` is an alert. -->
      <span
        v-if="unstarted && props.starting"
        class="starting-read"
        role="status"
        data-cy="session-starting"
      >
        <span class="spin"></span>Starting…
      </span>

      <!-- Rendered only when there is a name to render: with no session and no default handed in
         there is nothing true to say, and an empty chip is a control that looks broken. -->
      <span
        v-else-if="providerChip !== ''"
        class="provider-chip"
        :title="providerDetail"
        data-cy="provider-chip"
      >
        <span class="dot"></span
        ><ProviderLabel v-if="props.session" :provider="props.session.provider" /><template
          v-else
          >{{ providerChip }}</template
        >
      </span>

      <!-- Requested, not in effect. Dashed and grey on purpose — see the computed above. -->
      <span
        v-if="pendingMarker"
        class="pending-tag"
        data-cy="live-settings-pending"
        :title="`You asked for ${pendingMarker.replace(' requested', '')}. It applies from your next message — the turn now running keeps what it started with. Requested in the drawer's Open tab.`"
      >
        <svg class="icon"><use href="#i-refresh" /></svg>{{ pendingMarker }}
      </span>

      <!-- ⚠️ **Two axes, and only ONE of them is the standing** (076). What the conversation is
         doing is the lockup beside the title; this is whether the provider is still with us. They
         agree most of the time and disagree exactly when it matters — a turn that is "working"
         while the provider has gone silent is the stuck-turn case. ⛔ Quiet, because a permanent
         `provider live` on every conversation is furniture, and §1.4 says what the loud thing is.
         -->
      <span
        v-if="liveness && providerSilent"
        class="liveness waiting"
        :title="livenessDetail ?? ''"
        data-cy="session-liveness"
        :data-state="liveness.state"
      >
        silent {{ silentFor }}s
      </span>

      <!-- Show the compact YOLO marker only in automatic approval mode. Changes belong on the
           agent card; `data-mode` retains the enum read by live checks. Keep the marker to
           {@link YOLO_LABEL} without extra reach or confirmation clauses.

           ⚑ **What the clauses said, and where each fact is now.** *"Nothing is asked"* is `171`'s
           and is about the PROMPT; *"nothing is confined"* is `367`'s and is about REACH — `364`
           measured it on both providers and it is the same answer in this mode, no sandbox and the
           login's own scope, which is why it was provider-blind. ⛔ **Both survive in
           {@link yoloTitle} in plain words** — *"runs commands and edits files without asking, and
           nothing this app configures confines them"* — together with the half the ADAPTER declares.

           🔴 **And the argument that makes this more than obedience.** `171 §3`'s own rule is that
           the consequence must be said **where the mode is CHOSEN** — and this pill is not that
           place. ⚑ The two surfaces where a person chooses it, the front door's `launch-approval`
           and the agent card's `CardApproval`, both render the whole of `YOLO_MEANS` plus the adapter's note,
           visibly and unfolded, and `a-mode-that-says-what-it-does.dom.test.ts` §3 still pins them.
           ⛔ **What is left here is a REMINDER of a mode you set deliberately**, on the one bar
           `EXT-010` §1.2 says is fighting for horizontal space.

           ⚠️ **What this costs, stated plainly:** the reach is no longer readable at a glance — it
           takes a hover. ⚑ **What it buys:** 185px back on the bar, and the mark reads as a state
           word rather than as a sentence competing with the standing.
           ⚑ **Both live smoke steps read this pill with `/YOLO/`**, a regex over the trimmed text,
           so the shorter mark does not move them. -->
      <span
        v-if="session"
        class="liveness auto yolo-mark"
        data-cy="session-approval-indicator"
        :data-mode="session.approvalMode"
        :data-pending="session.pendingApprovalMode ?? ''"
        :title="yoloTitle"
      >
        <span class="dot"></span>{{ session.approvalMode === 'auto' ? 'Auto' : 'Ask' }}
        <span v-if="session.pendingApprovalMode" data-cy="session-approval-next">
          → {{ session.pendingApprovalMode === 'auto' ? 'Auto' : 'Ask' }} next message
        </span>
      </span>
    </div>

    <span class="sep"></span>

    <!-- ⛔ **Everything that NEVER gives** (`578`, `EXT-010` §1.2). `flex: 0 0 auto` on the group,
         so the acts keep their words at every width the app can be and the state beside them is
         what yields. ⚠️ The order inside is unchanged and its argument is unchanged with it. -->
    <div class="header-acts">
      <!-- 🔴 **Hand it back** (523 — `519` item 3, HO-045 §1) — the press that undoes *Take it over
         and open it*, so a look at a conversation costs nothing permanent.
         ⛔ **FIRST in the act cluster**, right after `.sep` — this bar's states-versus-acts
         boundary.
         One press hands back the conversation. The person can take it over again.
         ⛔ **Drawn only where the host says the press would be allowed** — `handBackOffer` reads
         `CreatedSession.mayHandItBack`, which is `RuntimeHost.mayHandBack`'s own answer. A
         conversation this window STARTED offers nothing here (`106`: a control that cannot act is
         not offered), and the host refuses the same call `started-here` if anything sends it. -->
      <button
        v-if="handBack"
        class="ghost-button"
        type="button"
        data-cy="hand-it-back"
        @click="emit('handBack')"
      >
        <svg class="icon"><use href="#i-revert" /></svg>{{ handBack.action }}
      </button>

      <!-- Archive is the everyday way to put a conversation away: it keeps everything. Delete
           opens a confirmation that lists what it would remove, and removes nothing by itself. -->
      <button
        v-if="session && props.archive"
        class="ghost-button"
        type="button"
        :disabled="archiving"
        title="Stop it and take it out of the lists. Everything is kept; All conversations brings it back."
        data-cy="archive-conversation"
        @click="archiveIt"
      >
        <svg class="icon"><use href="#i-archive" /></svg>Archive
      </button>
      <button
        v-if="session && props.archive"
        class="ghost-button"
        type="button"
        title="See what deleting this conversation would remove, and choose"
        data-cy="delete-conversation"
        @click="emit('delete')"
      >
        Delete…
      </button>

      <!-- Expose the MCP tool inventory and its count in the header. Launch-time tools need not appear in `config.toml`, and a count hidden behind a drawer tab is hard to discover. The strip has no room for another tab at its minimum width. When unknown, omit the count rather than show zero; see {@link toolCount}. -->
      <button
        v-if="session && toolCount !== null"
        class="icon-button badged"
        type="button"
        :title="toolsTitle"
        data-cy="open-session-tools"
        :data-count="toolCount"
        @click="emit('openTools')"
      >
        <svg class="icon"><use href="#i-tool" /></svg>
        <span class="count" data-cy="session-tools-count">{{ toolCount }}</span>
      </button>

      <!-- The drawer, and the badge that is the point of it. Attention trace #1: it is OUTSIDE the
         drawer, so a shut drawer hides the list and never the fact. -->
      <button
        v-if="session"
        class="icon-button badged"
        :class="{ on: props.drawerOpen, urgent }"
        type="button"
        :data-on="props.drawerOpen"
        :data-waiting="props.waiting"
        :data-urgent="urgent"
        :aria-pressed="props.drawerOpen"
        :title="
          props.waiting > 0
            ? `${props.waiting} waiting on you — open questions, permissions, agents and todos`
            : `The agent and its settings, events and what is open in this conversation (${props.drawerOpen ? 'on' : 'off'})`
        "
        :aria-label="panelToggleName"
        data-cy="toggle-session-panel"
        @click="emit('toggleDrawer')"
      >
        <svg class="icon"><use href="#i-alert" /></svg>
        <span
          v-if="props.waiting > 0"
          class="badge"
          data-cy="session-panel-badge"
          aria-hidden="true"
        >
          {{ props.waiting }}
        </span>
      </button>
    </div>
  </header>

  <p v-if="livenessDetail && liveness?.state !== 'live'" class="liveness-detail">
    {{ livenessDetail }}
  </p>

  <!-- Main's own words for an archive it refused, whole: a refusal says what to do next. -->
  <p v-if="archiveRefused" class="act-refused" role="alert" data-cy="archive-refused">
    {{ archiveRefused }}
  </p>
</template>

<style scoped>
.session-header {
  display: grid;
  height: auto;
  flex: 0 0 auto;
  align-items: center;
  padding: var(--space-10) var(--space-12) var(--space-8);
  border-bottom: 0;
  background: var(--panel);
  gap: var(--space-4) var(--space-6);
  min-height: var(--surface-header-h);
  grid-template-columns: auto minmax(0, 1fr) auto;
}

/* The conversation's row (plate, title, state word) spans the bar's first line. */
.session-header > .conversation-row {
  grid-column: 1 / 3;
  grid-row: 1;
}

.header-spacer {
  flex: 1;
  display: none;
}

/* Keeps the compact plate's height (its 24px circle, 9% gap and 3px underline) when the plate is
   left out, so the header does not move as the panel opens, closes or changes tab. */
.agent-standing {
  display: flex;
  min-height: calc(24px * 1.09 + 3px);
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-4);
  grid-column: 1;
  grid-row: 2;
}

.header-state {
  display: flex;
  min-width: 0;
  flex: 0 1 auto;
  align-items: center;
  gap: var(--space-3) var(--space-6);
  grid-column: 1 / 3;
  grid-row: 2;
  flex-wrap: wrap;
}

.header-acts {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-3);
  grid-column: 3;
  grid-row: 1 / 3;
}

/* A wait on purpose is a sentence: it is cut at this width, and its whole is on its title. */
.agent-standing .standing-word {
  overflow: hidden;
  max-width: 56ch;
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-bold);
  letter-spacing: var(--tracking-tight);
  line-height: var(--leading-tight);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.provider-history {
  min-width: 0;
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}

.standing-word.live {
  color: var(--accent-text-pale);
}

.standing-word.waiting {
  color: var(--waiting-text-label);
}

.provider-chip {
  display: inline-flex;
  align-items: center;
  color: var(--muted);
  font: var(--fw-medium) var(--type-caption) / 1 var(--font-mono);
  gap: var(--space-3);
  white-space: nowrap;
}

.provider-chip .dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  background: var(--accent-2);
}

.starting-read {
  display: inline-flex;
  height: 26px;
  align-items: center;
  padding: 0 var(--space-4);
  border: var(--border-width) solid var(--accent-border);
  border-radius: var(--radius-sm);
  background: var(--accent-fill);
  color: var(--accent-text);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
  white-space: nowrap;
}

.starting-read .spin {
  width: 10px;
  height: 10px;
  border: 1.5px solid var(--accent-border); /* raw: glyph stroke, drawn at its own width */
  border-radius: var(--radius-pill);
  border-top-color: var(--accent-text);
  animation: launch-spin 0.8s linear infinite;
}

@keyframes launch-spin {
  to {
    transform: rotate(360deg);
  }
}

.pending-tag {
  display: inline-flex;
  overflow: hidden;
  min-width: 0;
  height: 22px;
  flex: 0 1 auto;
  align-items: center;
  padding: 0 var(--space-4);
  border: var(--border-width) dashed var(--line-strong);
  border-radius: var(--radius-sm);
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pending-tag .icon {
  width: 10px;
  height: 10px;
}

.liveness {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  gap: var(--space-3);
  white-space: nowrap;
}

.liveness .dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--muted);
}

.liveness.waiting {
  color: var(--waiting-text-label);
}

.yolo-mark {
  flex: 0 0 auto;
  font-size: var(--type-caption);
}

.yolo-mark .dot {
  width: 5px;
  height: 5px;
}

.liveness.auto {
  color: var(--waiting);
}

/* A zero basis keeps it on the line it starts on; it grows into what is left and cuts there. */
.now {
  display: flex;
  min-width: 0;
  flex: 1 1 0;
  align-items: center;
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-3);
  white-space: nowrap;
}

.now-dot {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: var(--radius-pill);
  background: var(--muted);
}

.now-dot:not(:first-child) {
  margin-left: var(--space-3);
}

.now-copy {
  overflow: hidden;
  min-width: 0;
  flex: 0 1 auto;
  color: var(--text-soft);
  text-overflow: ellipsis;
}

.now-at {
  flex: 0 0 auto;
}

.liveness.auto .dot {
  background: var(--waiting);
}

.sep {
  width: var(--border-width);
  height: 26px;
  flex: 0 0 auto;
  background: var(--line);
  display: none;
}

.icon-button {
  display: grid;
  width: var(--control-icon);
  height: var(--control-icon);
  flex: 0 0 auto;
  padding: 0;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--wash-2);
  color: var(--muted);
  place-items: center;
}

.icon-button:hover {
  background: var(--wash-5);
  color: var(--text-soft);
}

.icon-button.on {
  border-color: var(--accent-border);
  background: var(--accent-fill);
  color: var(--accent-text);
}

.badged {
  position: relative;
  overflow: visible;
}

.icon-button.urgent {
  border-color: var(--waiting-pill-border);
  background: var(--waiting-bg);
  color: var(--waiting-text-label);
  animation: attn 1.8s ease-in-out infinite;
}

@keyframes attn {
  0%,
  100% {
    box-shadow: 0 0 0 0 transparent;
  }

  50% {
    box-shadow: var(--waiting-glow-wide);
  }
}

.badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border: var(--border-width) solid var(--waiting-pill-border);
  border-radius: var(--radius-pill);
  /* The waiting wash over the header's own panel: opaque, so the corner of the button it sits on
     doesn't show through the count. */
  background: linear-gradient(var(--waiting-bg), var(--waiting-bg)), var(--panel);
  color: var(--waiting-text-label);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  line-height: 13px;
  text-align: center;
}

.count {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--panel);
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  font-variant-numeric: tabular-nums;
  line-height: 12px;
  text-align: center;
}

.ghost-button {
  display: inline-flex;
  height: var(--control-h);
  align-items: center;
  padding: 0 var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--wash-2);
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-4);
}

.ghost-button:hover {
  background: var(--wash-5);
  color: var(--text-soft);
}

.liveness-detail {
  flex: 0 0 auto;
  margin: 0;
  padding: var(--space-3) var(--space-12);
  border-bottom: var(--border-width) solid var(--line);
  color: var(--muted);
  font-size: var(--type-caption);
}

.ghost-button:disabled {
  cursor: default;
  opacity: 0.6;
}

.act-refused {
  flex: 0 0 auto;
  margin: 0;
  padding: var(--space-3) var(--space-12);
  border-bottom: var(--border-width) solid var(--line);
  color: var(--danger-text);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}
</style>
