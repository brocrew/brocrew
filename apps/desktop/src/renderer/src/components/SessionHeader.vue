<script setup lang="ts">
import ProviderLabel from './ProviderLabel.vue'
import { useProviderLabel } from '../composables/useProviderLabel'
import { useHeaderStanding } from '../composables/useHeaderStanding'
import { useWaitPlace } from '../composables/useWaitPlace'
import BackButton from './BackButton.vue'
import ConversationRow from './ConversationRow.vue'
import ConversationStarButton from './ConversationStarButton.vue'
import MarkdownWords from './MarkdownWords.vue'
import ProviderLimitHistory from './ProviderLimitHistory.vue'
import { computed, ref, useId, watch } from 'vue'
import {
  theWorkThatNamesItSaid,
  theWorkThatNamesItSaidWithoutItsLabel,
} from '../../../shared/piece-called'
import { clockTime } from '../../../shared/clock'
import ActivityPill from './ActivityPill.vue'
import { fullTime } from '../lib/clock'
import { handBackOffer } from '../lib/handing-it-back'
import { basenameOf } from '../lib/paths'
import { askMeans, YOLO_MEANS } from '../lib/approval-mode'
import { onAServer } from '@brobot2/shared'
import type { SessionHeaderProps } from '../lib/session-header-props'
import ConversationTitleEditor from './ConversationTitleEditor.vue'
import { useProviderConnections } from '../composables/useProviderConnections'

/**
 * Serves a running conversation and the launcher: session is null there, and facts
 * about a session are left out rather than drawn blank.
 */
const props = withDefaults(defineProps<SessionHeaderProps>(), {
  desktopActions: true,
  drawerOpen: false,
  waiting: 0,
  defaultProvider: undefined,
  starting: false,
  named: null,
  rename: undefined,
  archive: undefined,
  activity: null,
  lastReportAt: null,
})

const emit = defineEmits<{
  handBack: []
  /** Open the confirmation that lists what deleting this conversation would remove. */
  delete: []

  toggleDrawer: []
  showFiles: []
  checkStatus: []
}>()

/**
 * Reads the host's mayHandItBack rather than re-deriving it, so the button and the
 * host's own check agree.
 */
const handBack = computed(() =>
  props.desktopActions === false ? null : handBackOffer(props.session),
)

const moreId = `conversation-more-${useId()}`

const identity = computed(() =>
  props.identity?.conversation === props.session?.sessionId ? (props.identity ?? null) : null,
)
const task = computed(() => {
  if (props.named === null) return null
  return props.compact
    ? theWorkThatNamesItSaidWithoutItsLabel(props.named, props.named.label)
    : theWorkThatNamesItSaid(props.named)
})
const title = computed(() => {
  if (!props.session) return 'New conversation'
  return (
    identity.value?.title ??
    task.value ??
    props.fallbackTitle ??
    (basenameOf(props.session.cwd) || props.session.sessionId)
  )
})

/** An archive in flight, and main's words when it refused one. */
const archiving = ref(false)
/** The menu closes on Delete, so the dialog is opened from the button that opened the menu. */
const moreButton = ref<HTMLButtonElement | null>(null)
function askToDelete(): void {
  moreButton.value?.focus()
  emit('delete')
}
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
 * Model and effort are the Agent panel's. With no session, the provider a new
 * conversation starts on.
 */
const providerChip = computed(() => props.session?.provider ?? props.defaultProvider ?? '')
const connections = useProviderConnections(() => props.desktopActions !== false)
const connection = computed(() =>
  connections.value.find(
    (row) => row.provider === props.session?.provider && row.id === props.session?.connectionId,
  ),
)
const connectionName = computed(() => connection.value?.name)

/** No session yet: the bar is titling the launcher. */
const unstarted = computed(() => props.session === null)
const compactNavigation = computed(() => props.compact && props.goBack !== undefined)

const providerLabel = useProviderLabel()
const providerDetail = computed(() => {
  if (!props.session) return 'the provider a new conversation starts on'
  const rows = props.session.liveness.agent ?? []
  return [
    `provider: ${providerLabel(props.session.provider)}`,
    ...rows.map((r) => `${r.label}: ${r.value}`),
  ].join(' · ')
})

const yoloTitle = computed(() => {
  const session = props.session
  const status = session ? props.capabilities?.[session.provider]?.approvals : undefined
  if (session?.approvalMode === 'ask')
    return `${askMeans(status, onAServer(connection.value))} Change it in Agent.`
  const declared = status?.state === 'available' ? status.note : undefined
  return `${YOLO_MEANS} ${declared ?? ''} Change it in Agent.`.replace(/\s+/g, ' ')
})

/** Dashed and grey: a request applies from the next message, not the running turn. */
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
  said,
  saysANumber,
  statusTone,
  liveness,
  silentFor,
  providerSilent,
  livenessDetail,
} = useHeaderStanding(props)
const { standingLine, secondLine, waitsBelow, noRoomBelow } = useWaitPlace(saysANumber)

const reportedAt = computed(() => clockTime(props.lastReportAt ?? undefined))
const reportedAtFull = computed(() => fullTime(props.lastReportAt ?? undefined))

const urgent = computed(() => props.waiting > 0 && !props.drawerOpen)

/** Same name open or shut: aria-pressed already says which. */
const panelToggleName = computed(() =>
  props.waiting > 0
    ? `Show or hide the panel, ${props.waiting} waiting on you`
    : 'Show or hide the panel',
)
</script>

<template>
  <header
    class="session-header"
    :class="{
      compact: props.compact,
      'with-back': props.goBack !== undefined,
      'has-conversation': !unstarted,
    }"
    :title="reportedAtFull || undefined"
    data-cy="session-header"
  >
    <BackButton v-if="props.goBack" class="header-back" @click="props.goBack" />
    <ConversationRow
      :inert="props.inactive || undefined"
      :form="props.compact && props.goBack ? 'stacked' : 'compact'"
      :plate="unstarted || props.compact ? 'compact' : 'header'"
      id-prefix="header"
      :row="{
        id: props.session?.sessionId ?? 'new',
        facets: unstarted && props.starting ? null : props.facets,
        state: props.state,
        plateLabel: title,
        head: 'plain',
        title,
        status: {},
      }"
      :silent-seconds="liveness?.state === 'silent' ? silentFor : undefined"
    >
      <template #title>
        <ConversationTitleEditor
          :compact="props.compact"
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
        <div
          v-if="!(unstarted && props.starting)"
          ref="standingLine"
          class="agent-standing"
          :class="{
            long: said.text.length > 'Waiting on you'.length,
            numbered: saysANumber,
            below: waitsBelow,
          }"
          data-cy="agent-standing"
        >
          <span v-if="compactNavigation && props.agentName" class="header-agent-name">
            {{ props.agentName }} ·
          </span>
          <MarkdownWords
            v-if="
              !unstarted && !(standing === 'disconnected' && liveness?.state === 'disconnected')
            "
            compact
            class="standing-word"
            :class="statusTone"
            data-cy="session-status"
            :data-status="props.status ?? ''"
            :data-standing="standing"
            :lead="!props.providerLimit && onPurpose?.status ? `${onPurpose.lead}:` : undefined"
            v-bind="said"
          />
        </div>
        <!-- What the agent is doing and when it last reported, at the end of the line. It takes
               the room left on the line and cuts the activity there, so the bar never grows a row. -->
        <span v-if="props.activity || reportedAt !== ''" class="now" data-cy="shelf-now">
          <ActivityPill :line="props.activity" shelf />
          <span
            v-if="reportedAt !== ''"
            class="now-at"
            :title="reportedAtFull"
            data-cy="shelf-last-report"
            ><span class="now-dot"></span>last report
            <time :datetime="String(props.lastReportAt)" :title="reportedAtFull">{{
              reportedAt
            }}</time></span
          >
        </span>
      </template>
    </ConversationRow>

    <ProviderLimitHistory :history="props.providerLimit?.history" />

    <!-- ⚑ **Everything that GIVES WAY.** ⛔ `min-width: 0` and `flex: 0 1 auto` are the whole of
         `EXT-010` §1.2's structural repair: the bar had one flat run of items, so the button a
         person reaches for shrank at the same rate as a pill nobody presses, and an act lost its
         word to three letters on a window that is not narrow. Three groups now, and the priority
         is in the flex rather than in a comment. -->
    <div
      class="header-state"
      :class="{ single: !!props.session && !props.compact }"
      :inert="props.inactive || undefined"
    >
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
        <span class="bb-spinner" aria-hidden="true"></span>Starting…
      </span>

      <!-- Rendered only when there is a name to render: with no session and no default handed in
         there is nothing true to say, and an empty chip is a control that looks broken. -->
      <span
        v-else-if="providerChip !== '' && !compactNavigation"
        class="provider-chip"
        :title="providerDetail"
        data-cy="provider-chip"
      >
        <span class="dot"></span
        ><ProviderLabel v-if="props.session" :provider="props.session.provider" /><template
          v-else
          >{{ providerChip }}</template
        ><span v-if="connectionName" class="connection-name" :title="connectionName">
          · {{ connectionName }}</span
        >
      </span>

      <span
        v-if="waitsBelow"
        ref="secondLine"
        class="waits-below"
        :class="{ gone: noRoomBelow }"
        data-cy="session-status-below"
      >
        <MarkdownWords compact class="standing-word" :class="statusTone" v-bind="said" />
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
      <template v-if="liveness?.state === 'disconnected'">
        <span class="liveness waiting disconnected">{{
          liveness.checking ? 'Checking…' : 'Disconnected.'
        }}</span>
        <button
          v-if="props.desktopActions !== false && !liveness.checking"
          type="button"
          class="bb-button"
          @click="emit('checkStatus')"
        >
          Check again
        </button>
      </template>
      <span v-if="liveness?.stopRequested" class="liveness waiting">Stop requested</span>

      <!-- Mode changes belong on the agent card; the header shows the confirmed mode. -->
      <span
        v-if="session && (!compactNavigation || session.pendingApprovalMode)"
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

    <!-- ⛔ **Everything that NEVER gives** (`578`, `EXT-010` §1.2). `flex: 0 0 auto` on the group,
         so the acts keep their words at every width the app can be and the state beside them is
         what yields. ⚠️ The order inside is unchanged and its argument is unchanged with it. -->
    <div class="header-acts" :inert="props.inactive || undefined">
      <!-- The acts on a whole conversation, behind one press. Each is drawn only where it can act:
           Hand it back where the host allows it (`handBackOffer`), Archive and Delete… where the
           screen supplies an archive. Archive keeps everything; Delete… opens a confirmation. -->
      <template v-if="handBack || (session && props.archive)">
        <button
          ref="moreButton"
          class="icon-button"
          type="button"
          :popovertarget="moreId"
          :style="{ anchorName: `--${moreId}` }"
          aria-label="More actions"
          title="More actions"
          data-cy="conversation-more"
        >
          ⋯
        </button>
        <div
          :id="moreId"
          class="bb-menu more-menu"
          popover="auto"
          role="group"
          aria-label="More actions"
          data-cy="conversation-more-menu"
          :style="{ positionAnchor: `--${moreId}` }"
        >
          <button
            v-if="handBack"
            class="bb-menu-item"
            type="button"
            :popovertarget="moreId"
            popovertargetaction="hide"
            data-cy="hand-it-back"
            @click="emit('handBack')"
          >
            <svg class="icon"><use href="#i-revert" /></svg>{{ handBack.action }}
          </button>
          <template v-if="session && props.archive">
            <button
              class="bb-menu-item"
              type="button"
              :popovertarget="moreId"
              popovertargetaction="hide"
              :disabled="archiving"
              title="Stop and archive; history stays in All conversations."
              data-cy="archive-conversation"
              @click="archiveIt"
            >
              <svg class="icon"><use href="#i-archive" /></svg>Archive
            </button>
            <button
              class="bb-menu-item"
              type="button"
              :popovertarget="moreId"
              popovertargetaction="hide"
              title="See what deleting this conversation would remove, and choose"
              data-cy="delete-conversation"
              @click="askToDelete"
            >
              Delete…
            </button>
          </template>
        </div>
      </template>

      <!-- The same star the list draws, so starring here shows there and the other way round. -->
      <ConversationStarButton
        v-if="session && props.desktopActions !== false"
        :target="session.sessionId"
        :name="title"
      />

      <button
        v-if="session && props.desktopActions !== false && !props.drawerOpen"
        type="button"
        class="bb-button bb-button--quiet files-here"
        title="Files here"
        aria-label="Files here"
        data-cy="show-conversation-files"
        @click="emit('showFiles')"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-file" /></svg><span>Files here</span>
      </button>
      <!-- The drawer, and the badge that is the point of it. Attention trace #1: it is OUTSIDE the
         drawer, so a shut drawer hides the list and never the fact. -->
      <button
        v-if="session && props.desktopActions !== false"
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
        <svg class="icon"><use href="#i-bot" /></svg>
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

  <p
    v-if="livenessDetail && liveness?.state !== 'live' && liveness?.state !== 'disconnected'"
    class="liveness-detail"
  >
    {{ livenessDetail }}
  </p>

  <!-- Main's own words for an archive it refused, whole: a refusal says what to do next. -->
  <p v-if="archiveRefused" class="act-refused" role="alert" data-cy="archive-refused">
    {{ archiveRefused }}
  </p>
</template>

<style scoped>
.files-here {
  gap: var(--space-3);
  padding-inline: var(--space-4);
  white-space: nowrap;
}
.files-here .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
}
@container (max-width: 584px) {
  .files-here span {
    display: none;
  }
}
.session-header {
  /* Inline size containment needs a width even when this header is a flex child. */
  box-sizing: border-box;
  width: 100%;
  container-type: inline-size;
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

.session-header.compact {
  min-height: 0;
  padding: var(--space-6) var(--space-7);
  background: var(--rail);
  color: var(--frame-ink, var(--chrome-text));
}

/* The conversation's row (plate, title, state word) spans the bar's first line. */
.session-header > .conversation-row {
  grid-column: 1 / 3;
  grid-row: 1;
}

/* The picture stands beside both lines of an opened conversation. The first line keeps the height
   the small picture gave it, so the conversation below stays where it is. */
.session-header.has-conversation:not(.compact) {
  grid-template-rows: minmax(calc(24px * 1.09 + 3px), auto);
}

.session-header.has-conversation:not(.compact) > .conversation-row {
  display: contents;
}

.session-header.has-conversation:not(.compact) :deep(.conversation-row > .agent-state) {
  grid-column: 1;
  grid-row: 1 / 3;
}

.session-header.has-conversation:not(.compact) :deep(.conversation-row > .rail-copy) {
  grid-column: 2;
  grid-row: 1;
}

.session-header.has-conversation:not(.compact) > .header-state {
  grid-column: 2;
}

/* A window narrower than the app scrolls sideways. The header's content ends at the window's edge, so
   its buttons are in view before anything is scrolled. Beside a panel it ends earlier by itself. */
@media (width < 800px) {
  .session-header.has-conversation:not(.compact) {
    padding-right: calc(
      var(--space-12) + max(0px, var(--app-min-w) - 100vw - var(--panel-beside, 0px))
    );
  }
}

/* A narrow header gives the title the room of the gaps, and some of that at its two ends. */
@container (max-width: 450px) {
  .session-header.has-conversation:not(.compact) :deep(.conversation-row > .agent-state) {
    margin-inline: calc(-1 * var(--space-4)) calc(-1 * var(--space-3));
  }

  .session-header.has-conversation:not(.compact) > .header-acts {
    margin-inline: calc(-1 * var(--space-3)) calc(-1 * var(--space-4));
  }
}

.session-header.with-back > .conversation-row,
.session-header.with-back > .header-state {
  grid-column: 2 / 3;
}

.session-header.compact.with-back {
  padding-block: var(--space-2);
  row-gap: 0;
}

.session-header.compact.with-back .agent-standing {
  min-height: 0;
}

.session-header.compact.with-back .header-state:empty {
  display: none;
}

.header-agent-name {
  overflow: hidden;
  max-width: 50%;
  flex: none;
  color: inherit;
  opacity: 0.76;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-header.compact .agent-standing .standing-word {
  color: inherit;
}

/* The bar is the frame's, also where the page below it is light. */
.session-header.compact .header-back {
  color: var(--frame-accent-text);
}

.session-header.compact .now {
  color: var(--frame-muted);
}

.session-header.compact .now :deep(.label) {
  color: var(--frame-text-soft);
}

.session-header.compact :is(.provider-chip, .pending-tag, .liveness) {
  color: var(--frame-ink, var(--chrome-text));
}

.header-back {
  grid-column: 1;
  grid-row: 1 / 3;
  min-height: 44px;
  padding: 0 var(--space-3);
  border: none;
  background: none;
  color: var(--accent-text);
  font: inherit;
  white-space: nowrap;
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

/* A long wait is cut before the title is, down to its first words; a short state never is, nor is
   the number of whom it waits on. */
.session-header:not(.compact) .agent-standing {
  min-width: 0;
  min-width: calc-size(max-content, min(size, 7em));
  flex-shrink: 1e6;
}

.session-header:not(.compact) :deep(.conversation-row > .rail-copy) {
  overflow: clip;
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

/* A narrower header must not push the transcript down. Pending settings can
   shorten to their tooltip. A very long account name can scroll with the row. */
.header-state.single {
  overflow-x: auto;
  flex-wrap: nowrap;
  scrollbar-width: thin;
}

.header-state.single .provider-chip {
  min-width: 0;
  overflow: hidden;
}

/* Without room the connection's name gives way first, then the provider's. */
.connection-name,
.header-state.single .provider-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.connection-name {
  flex-shrink: 1e6;
}

.header-state.single :is(.disconnected, .bb-button) {
  flex: none;
  order: -1;
}

.header-state.single:has(.bb-button) {
  padding-block: var(--space-7);
  margin-block: calc(-1 * var(--space-7));
}

/* Check again doesn't make the line taller, so the conversation below stays where it is. */
.session-header:not(.compact) > .header-state > .bb-button {
  margin-block: calc(-1 * var(--space-7));
}

/* Under its ⋯, ending where the ⋯ ends. */
.more-menu {
  position: fixed;
  margin: 0;
  inset: auto;
  position-area: block-end span-inline-start;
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
  grid-column: 1 / -1;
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
  flex: none;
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
  overflow: hidden;
  min-width: 0;
  flex: 1 1 0;
  align-items: center;
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-3);
  white-space: nowrap;
}

.now-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--muted);
  vertical-align: middle;
}

.now-at:not(:first-child) {
  margin-left: var(--space-3);
}

.now-at {
  overflow: hidden;
  min-width: 0;
  flex: 0 1 auto;
  text-overflow: ellipsis;
}

.liveness.auto .dot {
  background: var(--waiting);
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

.liveness-detail {
  flex: 0 0 auto;
  margin: 0;
  padding: var(--space-3) var(--space-12);
  border-bottom: var(--border-width) solid var(--line);
  color: var(--muted);
  font-size: var(--type-caption);
}

.more-menu .bb-menu-item:disabled {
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

<style scoped src="./SessionHeader.waits.css"></style>
<style scoped src="./SessionHeader.desktop.css"></style>
