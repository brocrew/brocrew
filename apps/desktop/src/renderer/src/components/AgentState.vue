<script lang="ts">
import compactingAvatar from '../assets/agents/compacting.png'
import idleAvatar from '../assets/agents/idle.png'
import replyingAvatar from '../assets/agents/replying.png'
import thinkingAvatar from '../assets/agents/thinking.png'
import toolAvatar from '../assets/agents/tool.png'
import workingAvatar from '../assets/agents/working.png'
import type { Doing } from '../lib/agent-state'

/** Module scope, so the map is built once rather than on every mount. */
const AVATAR: Record<Exclude<Doing, 'unknown'>, string> = {
  idle: idleAvatar,
  working: workingAvatar,
  thinking: thinkingAvatar,
  tool: toolAvatar,
  compacting: compactingAvatar,
  replying: replyingAvatar,
}
</script>

<script setup lang="ts">
import type { AgentState as OneState } from '../../../shared/agent-state-contracts'
import type { ConversationWait, HeldWork } from '../../../shared/task-contracts'
import { computed, useId } from 'vue'
import {
  accessibleName,
  beingCondition,
  isDotOnly,
  NEEDING_GLYPH,
  NEEDING_TOKEN,
  NEEDING_WORD,
  NEEDS_YOU,
  platePx,
  needsMarkOf,
  priorityDotToken,
  standingOf,
  underlineFor,
  workLeftBehind,
  type AgentFacets,
  type Being,
  type Needing,
  type SizeName,
} from '../lib/agent-state'

import { clockTime } from '../../../shared/clock'

/**
 * One agent's state. Not StateBadge.vue, which draws a document.
 * Its rules belong in lib/agent-state.ts, where tests reach them.
 */
const props = defineProps<{
  /** Absent ⇒ `unknown`: a faceless mark, never one of the six. */
  doing?: Doing
  /** Absent: no underline is painted. */
  being?: Being
  needing?: Needing
  /**
   * Declared, like the facets below, so a caller's v-bind of a whole facets object
   * reaches accessibleName instead of falling through as a root attribute.
   */
  detached?: boolean
  disconnected?: boolean
  scheduled?: boolean
  waiting?: ConversationWait
  work?: HeldWork
  owes?: readonly [string, ...string[]]
  /** Names who a wait is on or an answer is owed to, for the corner's description. */
  state?: OneState
  /** Absent: platePx's default. */
  size?: SizeName | number
  title?: string
  subtitle?: string
  /** The caller owns the clock; used only in the accessible name. */
  silentSeconds?: number
  /** The accessible name's subject. */
  label?: string
  /** The name is written beside the picture. */
  nameBeside?: boolean
}>()

const px = computed(() => platePx(props.size))
const dotOnly = computed(() => isDotOnly(px.value))

const avatar = computed(() =>
  props.doing && props.doing !== 'unknown' ? AVATAR[props.doing] : null,
)
const condition = computed(() => beingCondition(props.being))
/** The work mark is aria-hidden: accessibleName already says work is running or scheduled. */
const workLeft = computed(() => workLeftBehind(props))
const WORK_MARK = { background: '#i-terminal', scheduled: '#i-clock' } as const
const workMark = computed(() => (workLeft.value === null ? null : WORK_MARK[workLeft.value]))
const underline = computed(() => (props.being ? underlineFor(props.being) : null))
const needsMark = computed(() => needsMarkOf(facets.value))
const needsSays = computed(() =>
  props.needing ? NEEDING_WORD[props.needing] : needsMark.value ? NEEDS_YOU : undefined,
)
const dotToken = computed(() => priorityDotToken(facets.value))
const facets = computed<AgentFacets>(() => ({
  ...(props.doing ? { doing: props.doing } : {}),
  ...(props.being ? { being: props.being } : {}),
  ...(props.needing ? { needing: props.needing } : {}),
  ...(props.detached ? { detached: true } : {}),
  ...(props.disconnected ? { disconnected: true } : {}),
  ...(props.scheduled ? { scheduled: true } : {}),
  ...(props.waiting !== undefined ? { waiting: props.waiting } : {}),
  ...(props.work !== undefined ? { work: props.work } : {}),
  ...(props.owes !== undefined ? { owes: props.owes } : {}),
}))
const ariaLabel = computed(() =>
  accessibleName({
    ...facets.value,
    ...(props.label !== undefined ? { label: props.label } : {}),
    nameBeside: props.nameBeside,
    ...(props.silentSeconds !== undefined ? { silentSeconds: props.silentSeconds } : {}),
  }),
)

/** "Ali", "Ali and Ada", "Ali, Ada and Bo". */
function namesWords(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
}

/** Hourglass text while standingOf is 'elsewhere'; names who, and since when, from `state`. */
const waitSays = computed<string | null>(() => {
  if (standingOf(facets.value) !== 'elsewhere') return null
  const state = props.state
  if (state?.is === 'waiting-on-a-worker')
    return `Waiting on ${namesWords(state.on)}${since(state.since)}.`
  if (state?.is === 'waiting-on-an-answer') {
    return `Waiting on an answer from ${state.from}${since(state.since)}.`
  }
  return props.waiting === 'waiting-on-an-answer'
    ? 'Waiting on an answer from another agent.'
    : 'Waiting on another agent.'
})
/**
 * Speech-bubble text while standingOf is 'owes'; an answer wait ranks above it,
 * a worker wait or background/scheduled work below.
 */
const owesSays = computed<string | null>(() => {
  if (standingOf(facets.value) !== 'owes') return null
  const state = props.state
  const to = state?.is === 'owes-an-answer' ? state.to : props.owes
  const began = state?.is === 'owes-an-answer' ? state.since : undefined
  return to === undefined ? null : `Owes an answer to ${namesWords(to)}${since(began)}.`
})
/** " since 10:42", on the Mac's clock, or nothing. */
function since(at: number | null | undefined): string {
  const time = at == null ? '' : clockTime(at)
  return time === '' ? '' : ` since ${time}`
}
const cornerSays = computed(() => waitSays.value ?? owesSays.value)
const cornerId = useId()
const cornerMark = computed(() =>
  waitSays.value !== null ? '#i-hourglass' : owesSays.value !== null ? '#i-chat' : workMark.value,
)
const cornerKind = computed(() =>
  waitSays.value !== null ? 'waiting' : owesSays.value !== null ? 'owes' : workLeft.value,
)
</script>

<template>
  <span
    class="agent-state"
    role="img"
    :aria-label="ariaLabel"
    :aria-describedby="!dotOnly && cornerSays ? cornerId : undefined"
    :style="{ '--sz': `${px}px` }"
    data-cy="agent-state"
    :data-doing="props.doing ?? 'unknown'"
    :data-being="props.being"
    :data-needing="props.needing"
    :data-size="px"
    :data-dot="dotOnly"
  >
    <!-- Below the floor a 420px illustration is mud, so it degrades to ONE dot in the single most
         important colour and the row's own text carries the word (081 §4). The dot is NOT inside
         the plate — there is no plate down here, so it takes the surrounding surface's tokens like
         every other mark drawn straight on the app. -->
    <span
      v-if="dotOnly"
      class="doing-dot"
      :class="{ 'needing-dot': needsMark }"
      :style="{ '--_c': `var(${dotToken})` }"
      :title="needsSays"
      data-cy="agent-dot"
    >
      <!-- A dot that needs a person carries the glyph too: its colour alone would not say it. -->
      <svg v-if="needsMark" class="g" viewBox="0 0 24 24" aria-hidden="true">
        <use :href="NEEDING_GLYPH[needsMark]" />
      </svg>
    </span>

    <template v-else>
      <span v-if="props.title" class="as-title" data-cy="agent-title">{{ props.title }}</span>

      <!-- `data-on-white` is the light island (tokens.css §14). It is on the PLATE and not on the
           root, so the badges sitting on white get the paper values while the underline below keeps
           the surrounding surface's. -->
      <span class="plate" data-on-white data-cy="agent-plate">
        <img v-if="avatar" class="avatar" :src="avatar" alt="" data-cy="agent-avatar" />
        <span v-else class="doing-unknown" data-cy="agent-unknown"></span>

        <!-- The attention corner. NEEDING owns it (081 collision A). -->
        <span
          v-if="needsMark"
          class="badge needing"
          :style="{ '--_c': `var(${NEEDING_TOKEN[needsMark]})` }"
          :title="needsSays"
          data-cy="agent-needing"
        >
          <svg class="g" viewBox="0 0 24 24"><use :href="NEEDING_GLYPH[needsMark]" /></svg>
        </span>

        <!-- ⚑ **F023** · the corner the other two leave free: what it left scheduled or running,
             the other agent it waits on, or the one it owes an answer. -->
        <span
          v-if="cornerMark"
          class="badge work-mark"
          :data-mark="cornerKind"
          :title="cornerSays ?? undefined"
          aria-hidden="true"
        >
          <svg class="g" viewBox="0 0 24 24"><use :href="cornerMark" /></svg>
        </span>
        <span v-if="cornerSays" :id="cornerId" hidden>{{ cornerSays }}</span>

        <!-- The opposite corner, so `errored + permission` draws both facts. -->
        <span
          v-if="condition"
          class="badge being-cond"
          :style="{ '--_c': `var(${condition.token})` }"
          data-cy="agent-condition"
        >
          <svg class="g" viewBox="0 0 24 24"><use :href="condition.glyph" /></svg>
        </span>
      </span>

      <!-- Always rendered, hidden when there is no BEING: a facet arriving must not make the row
           taller. -->
      <span
        class="underline"
        :class="{ dotted: underline?.dotted, pulse: underline?.pulse, none: !underline }"
        :style="underline ? { '--_u': `var(${underline.token})` } : undefined"
        data-cy="agent-underline"
      ></span>

      <span v-if="props.subtitle" class="as-sub" data-cy="agent-subtitle">{{
        props.subtitle
      }}</span>
    </template>
  </span>
</template>

<style scoped>
.agent-state {
  display: inline-flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--sz) * 0.09);
}

/*
 * Use a circular plate so the round status badge has no square corner to clash with.
 */
.plate {
  position: relative;
  display: grid;
  width: var(--sz);
  height: var(--sz);
  flex: 0 0 auto;
  border: var(--border-width) solid var(--paper-line);
  border-radius: var(--radius-pill);
  /* The plate's own white, and the paper's own edge. Both are theme-invariant BY DESIGN: this is a
     piece of paper, and 010's paper looks the same in both modes. It is also why 081's two
     per-surface edge treatments collapsed into one — a hairline plus this shadow reads as a
     deliberate chip on near-black and as a card on paper, and the alternative was a second token
     for a difference nobody can see. */
  background: var(--badge-ink);
  /*
 * Keep the hairline to distinguish the plate on dark and paper surfaces. Repeated avatars use no shadow, avoiding visual noise across strips and task rows.
 */
  place-items: center;
}

.avatar {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-pill);
  object-fit: contain;
  -webkit-user-drag: none;
}

/* No face, because we have no DOING to claim. */
.doing-unknown {
  width: 52%;
  height: 52%;
  border: 2px dashed var(--faint); /* raw: glyph stroke, drawn at its own width */
  border-radius: var(--radius-pill);
}

.badge {
  position: absolute;
  display: grid;
  width: calc(var(--sz) * 0.34);
  min-width: 11px;
  height: calc(var(--sz) * 0.34);
  min-height: 11px;
  border-radius: var(--radius-pill);
  /* The ring is the plate showing through, which is what separates the disc from the art under it. */
  background: var(--_c);
  box-shadow: 0 0 0 2px var(--badge-ink); /* raw: ring that separates a dot from what is under it */
  place-items: center;
  transform: translate(-50%, -50%);
}

.needing {
  top: 15%;
  left: 85%;
}

.being-cond {
  top: 85%;
  left: 85%;
}
/* ⚑ F023 · the top-left corner, in the accent: work the agent left behind, not a thing it needs.
   Waiting on another agent is quiet: nothing there is the person's. */
.work-mark {
  top: 15%;
  left: 15%;
  background: var(--accent);
}
.work-mark[data-mark='waiting'] {
  background: var(--muted);
}

/* Not `.icon` — that class is 16px and `currentColor`, and this glyph is neither: it is the plate's
   own white on a solid state disc, at whatever fraction of the plate the badge is. */
.g {
  width: 62%;
  height: 62%;
  fill: none;
  stroke: var(--badge-ink);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2.6;
}

/* Outside the plate's footprint, so it never crosses the art. */
.underline {
  width: var(--sz);
  height: 3px;
  flex: 0 0 auto;
  border-radius: var(--radius-pill);
  background: var(--_u);
}

.underline.dotted {
  background: repeating-linear-gradient(90deg, var(--_u) 0 4px, transparent 4px 8px);
}

.underline.pulse {
  animation: agent-underline 1.4s ease-in-out infinite;
}

/* `visibility`, not `display`, so the row's height is the same with and without a BEING. */
.underline.none {
  visibility: hidden;
}

.doing-dot {
  width: 9px;
  height: 9px;
  flex: 0 0 auto;
  border-radius: var(--radius-pill);
  background: var(--_c);
}

/* Large enough to hold its glyph, and still inside the smallest plate's box. */
.needing-dot {
  display: grid;
  width: 14px;
  height: 14px;
  place-items: center;
}

.needing-dot .g {
  width: 72%;
  height: 72%;
}

.as-title {
  max-width: calc(var(--sz) * 2.6);
  overflow: hidden;
  margin-bottom: calc(var(--sz) * 0.05);
  color: currentcolor;
  font-size: max(var(--type-caption), calc(var(--sz) * 0.22));
  font-weight: var(--fw-semibold);
  letter-spacing: var(--tracking-tight);
  line-height: 1.1;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.as-sub {
  max-width: calc(var(--sz) * 2.8);
  overflow: hidden;
  margin-top: calc(var(--sz) * 0.06);
  color: currentcolor;
  font-size: max(var(--type-caption), calc(var(--sz) * 0.17));
  line-height: 1.2;
  opacity: 0.62;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@keyframes agent-underline {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.35;
  }
}

/* The only motion this component has, and the one setting nobody tests by hand. */
@media (prefers-reduced-motion: reduce) {
  .underline.pulse {
    animation: none;
  }
}
</style>
