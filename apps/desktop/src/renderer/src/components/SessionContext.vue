<script setup lang="ts">
import { computed } from 'vue'
import type { CapabilityStatus } from '../../../shared/runtime-ipc'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import CardCompactDoor from './CardCompactDoor.vue'
import type { CompactionFacts } from '../lib/compaction-offer'
import {
  barFraction,
  compactions,
  formatTokens,
  groupTokens,
  isRedline,
  percentText,
  reclaimed,
} from '../lib/context-meter'
import { ROLE_PROPERTIES } from '../lib/text-roles'
import type { TranscriptState } from '../lib/transcript'
import { isVisibleIn } from '../lib/transcript-mode'

/**
 * The Context popup's body: the meter, what the provider reported, the compactions, and the
 * compact control. No amber: that is the waiting-on-you signal, so pressure is fill plus --danger.
 */
const props = defineProps<{
  /**
   * The control projection: the live meter and the full compaction count, not the fold on screen.
   */
  state: TranscriptState
  /** The fold on screen, when it differs. Reachability of the jump targets only. */
  shown?: TranscriptState

  provider: string
  /** The provider's requestCompaction capability; the offer also needs `conversation`. */
  capability: CapabilityStatus | null
  /** The conversation's send facts; without them nothing is offered and the line says so. */
  conversation?: CompactionFacts | null
}>()

const emit = defineEmits<{
  navigate: [itemId: string]
  /** `queue` means after the running turn, as compactionOffer chose. */
  compactNow: [intent: 'now' | 'queue']
}>()

const reading = computed(() => props.state.meter.reading)

const shape = computed(() => reading.value.kind)
const limit = computed(() => isRedline(reading.value))
/** Null unless proportional: an inline width would override the CSS's full-width tokens bar. */
const fill = computed(() =>
  reading.value.kind === 'proportional'
    ? `${(barFraction(reading.value) * 100).toFixed(2)}%`
    : null,
)

/** An em-dash, not 0%, when there is no reading. */
const figure = computed(() => {
  const value = reading.value
  if (value.kind === 'unknown') return '—'
  if (value.kind === 'tokens') return formatTokens(value.used)
  return percentText(value) ?? '—'
})

const unit = computed(() => (shape.value === 'proportional' ? '%' : ''))

const caption = computed(() => {
  const value = reading.value
  if (value.kind === 'unknown') return null
  if (value.kind === 'tokens') return { top: 'window size', strong: 'not reported' }
  return { top: `${groupTokens(value.used)} of`, strong: `${groupTokens(value.window)} tokens` }
})

/** From `state`, not `shown`, so the tally is the full count; `reachable` checks `shown`. */
const history = computed(() => compactions(props.state))
const latest = computed(() => history.value.at(-1) ?? null)
const reclaim = computed(() => (latest.value ? reclaimed(latest.value) : null))

const line = computed(() => {
  const value = reading.value
  if (value.kind === 'unknown')
    return {
      icon: '#i-info',
      text: 'Context usage not reported yet.',
    }
  if (value.kind === 'tokens')
    return {
      icon: '#i-info',
      text: 'Tokens used; limit unknown.',
    }
  if (limit.value)
    return {
      icon: '#i-alert',
      text: 'Almost full. Earlier turns may be summarized soon.',
    }
  if (latest.value)
    return {
      icon: '#i-compact',
      text: 'Room to work.',
    }
  return { icon: '#i-check', text: 'Context has room.' }
})

const source = computed(() => {
  const meter = props.state.meter
  const rows: { k: string; v: string }[] = [{ k: 'provider', v: props.provider }]
  rows.push({ k: 'reports', v: meter.source ?? 'nothing yet' })
  rows.push({
    k: 'window',
    v: reading.value.kind === 'proportional' ? `${groupTokens(reading.value.window)} tok` : '—',
  })
  if (meter.at !== null) rows.push({ k: 'updated', v: clockTime(meter.at) })
  return rows
})

/** A boundary not in the shown fold has nowhere to scroll to, so its row is disabled. */
const reachable = computed(() => {
  const found = new Set<string>()
  for (const item of (props.shown ?? props.state).items) {
    if (item.kind === 'compaction' && isVisibleIn(item)) found.add(item.id)
  }
  return found
})
</script>

<template>
  <div class="session-context" :style="ROLE_PROPERTIES" data-cy="session-context">
    <p v-if="latest" class="ctx-note">
      Last compaction: <b data-cy="context-last-compaction">{{ clockTime(latest.at) }}</b>
    </p>

    <div class="meter" :class="`m-${shape}`" :data-shape="shape" :data-limit="limit">
      <div class="meter-head">
        <span class="meter-figure" data-cy="context-figure"
          >{{ figure }}<span v-if="unit" class="u">{{ unit }}</span></span
        >
        <span v-if="caption" class="meter-caption" data-cy="context-caption"
          >{{ caption.top }} <b>{{ caption.strong }}</b></span
        >
        <span v-else class="meter-caption">no reading yet</span>
      </div>

      <div class="gauge">
        <div class="gauge-track">
          <!-- No fill at all when there is nothing to fill it from. A zero-width bar and a dashed
               empty ring are different statements, and only the second one is true. -->
          <div
            v-if="shape !== 'unknown'"
            class="gauge-fill"
            data-cy="context-fill"
            :style="fill ? { width: fill } : undefined"
          ></div>
          <!-- The tokens-only cap: the bar fades open at the right and ends in a dashed edge. There
               is no denominator, so there is no end — and the drawing says so. -->
          <div v-if="shape === 'tokens'" class="gauge-open"></div>
        </div>
        <div class="gauge-scale">
          <span>0</span>
          <span v-if="reading.kind === 'proportional'">{{ formatTokens(reading.window) }}</span>
          <span v-else-if="shape === 'tokens'" class="open">? · unbounded</span>
          <span v-else>window</span>
        </div>
      </div>

      <p class="meter-read" data-cy="context-reading-line">
        <svg class="icon"><use :href="line.icon" /></svg>
        <span>{{ line.text }}</span>
      </p>

      <!-- Green because it is the good thing that just happened: headroom came back. Keyed off the
           newest boundary's own numbers, so it exists only where the provider gave both ends —
           never for Codex, which gives neither. -->
      <p v-if="reclaim !== null" class="reclaimed" data-cy="context-reclaimed">
        <svg class="icon"><use href="#i-check" /></svg>
        <!-- The time is a clause, not a suffix: `clockTime(undefined)` is an empty string, so an
             untimed compaction used to render "…reclaimed at " with nothing after it (finding 22). -->
        ≈{{ formatTokens(reclaim) }} reclaimed<template v-if="latest?.at !== undefined">
          at {{ clockTime(latest.at) }}</template
        >
      </p>
    </div>

    <div class="ctx-source" data-cy="context-source">
      <div v-for="row in source" :key="row.k" class="row">
        <span class="k">{{ row.k }}</span>
        <span class="v">{{ row.v }}</span>
      </div>
    </div>

    <div class="ctx-hist">
      <div class="h">
        Compactions
        <!-- The tally and the rows are the same array, and the rows and the transcript boundaries
             are the same items. There is no second count to drift. -->
        <span class="tally" data-cy="context-tally">{{ history.length }}</span>
      </div>
      <button
        v-for="entry in history"
        :key="entry.id"
        type="button"
        class="hist-row"
        :data-cy="`context-compaction-${entry.id}`"
        :disabled="!reachable.has(entry.id)"
        :title="
          reachable.has(entry.id)
            ? 'Jump to it in the transcript'
            : 'Not in the part of the conversation on screen'
        "
        @click="emit('navigate', entry.id)"
      >
        <svg class="icon"><use href="#i-compact" /></svg>
        <span class="when" :title="fullTime(entry.at)">{{ clockTime(entry.at) }}</span>
        <span v-if="entry.before !== undefined && entry.after !== undefined" class="amt">
          ≈{{ formatTokens(entry.before) }} → {{ formatTokens(entry.after) }}
        </span>
        <!-- No magnitude is a real outcome, not a blank to be filled. -->
        <span v-else class="amt">no size reported</span>
        <span class="jump">
          {{ reachable.has(entry.id) ? 'jump to it' : 'off screen' }}
          <svg v-if="reachable.has(entry.id)" class="icon arrow"><use href="#i-arrow" /></svg>
        </span>
      </button>
      <p v-if="history.length === 0" class="none">None yet this session.</p>
    </div>

    <div class="ctx-defer">
      <CardCompactDoor
        in-context
        :capability="capability"
        :conversation="conversation ?? null"
        @compact-now="(intent) => emit('compactNow', intent)"
      />
    </div>
  </div>
</template>

<style scoped>
/* 🔴 **529 · every size in this stylesheet names a ROLE** (`lib/text-roles.ts`), and the one that
   does not is `.meter-figure` — see its rule. ⛔ Nothing in `tokens.css` moved; what moved is
   which token the prose takes. `525` measured this tab's explanatory and source prose at 8.5/8 px
   against a scale whose §9 reserves under 9 px for micro-labels and badges.

   ⚑ **`--ctx-line` is `526`'s lever, applied to the two places this tab repeats a row.** A row
   whose line box is a fixed LENGTH costs the same whatever size the text inside it is — 12 px,
   which is `768/64` and therefore lands exactly on a layout unit — so the source rows and the
   compaction rows did not grow when their text did. */
.session-context {
  /* Rounded to a whole pixel, so a repeated row's height is exact at any type size. */
  --ctx-line: round(nearest, calc(var(--leading-tight) * var(--type-caption)), 1px);

  display: flex;
  min-height: 0;
  flex-direction: column;
}

.ctx-note {
  margin: 0;
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  color: var(--faint);
  font-size: var(--role-prose);
  line-height: var(--leading-relaxed);
}

.ctx-note b {
  color: var(--text-soft);
  font-weight: var(--fw-semibold);
}

.meter {
  padding: var(--space-8) var(--space-7) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
}

.meter-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
}

/* The primary quantity stays larger than prose, using the shared display role.
 * test/lib/drawer-tab-roles.ts keeps its off-scale roster entry. */
.meter-figure {
  color: var(--text);
  font-size: var(--type-display);
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-bold);
  letter-spacing: var(--tracking-tight);
  line-height: 1;
}

.meter-figure .u {
  margin-left: var(--space-1);
  color: var(--muted);
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
}

.meter-caption {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--role-value);
  line-height: var(--leading-tight);
  text-align: right;
}

.meter-caption b {
  color: var(--text-soft);
}

.gauge {
  margin-top: 13px;
}

.gauge-track {
  position: relative;
  overflow: hidden;
  height: 10px;
  /* `--wash-3`, NOT `--wash-4`: 086 caught that `--wash-4` is never redeclared in the light scope,
     so a `--wash-4` track inherits the dark near-transparent white and vanishes on paper. */
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--wash-3);
}

.gauge-fill {
  position: absolute;
  inset: 0 auto 0 0;
  width: 0;
  border-radius: var(--radius-pill);
  background: var(--accent);
  transition: width var(--dur-medium) var(--ease-out);
}

/* Nothing pulses and nothing loops. The only motion in this feature is the fill changing width, and
   a reader who has asked for less of it gets a number that simply updates. */
@media (prefers-reduced-motion: reduce) {
  .gauge-fill {
    transition: none;
  }
}

/* UNKNOWN — 081's vocabulary, reused verbatim: a dashed `--faint` ring and no fill. */
.meter.m-unknown .gauge-track {
  border: 1.5px dashed var(--faint); /* raw: glyph stroke, drawn at its own width */
  background: transparent;
}

.meter.m-unknown .meter-figure {
  color: var(--faint);
  font-size: var(--type-title);
}

/* TOKENS-ONLY — a magnitude, not a proportion. The bar runs the whole track and fades out at the
   right, capped with a dashed edge: there is no denominator, so there is no end to draw. */
.meter.m-tokens .gauge-fill {
  width: 100%;
  border-radius: var(--radius-pill) 0 0 var(--radius-pill);
  background: linear-gradient(90deg, var(--accent) 0 62%, var(--accent-alpha-22) 100%);
}

.gauge-open {
  position: absolute;
  top: -2px;
  right: 0;
  bottom: -2px;
  width: 0;
  border-right: 1.5px dashed var(--faint); /* raw: glyph stroke, drawn at its own width */
}

/* REDLINE — `--danger`, and this is the only red in the feature. Red is a fuel-gauge reading; amber
   is the attention channel's and appears nowhere here. */
.meter[data-limit='true'] .gauge-fill {
  background: var(--danger);
}

.meter[data-limit='true'] .meter-figure {
  color: var(--danger-text-pale);
}

.meter[data-limit='true'] .meter-read {
  color: var(--danger-text);
}

.meter[data-limit='true'] .meter-read .icon {
  color: var(--danger);
}

.gauge-scale {
  display: flex;
  justify-content: space-between;
  margin-top: var(--space-3);
  color: var(--faint);
  font-family: var(--font-mono);
  /* `meta` — the axis is ABOUT the gauge rather than in it, the same role the clock wears. */
  font-size: var(--role-meta);
}

.meter-read {
  display: flex;
  align-items: flex-start;
  margin: var(--space-5) 0 0;
  color: var(--muted);
  font-size: var(--role-prose);
  line-height: var(--leading-relaxed);
  gap: var(--space-3);
}

.meter-read .icon {
  width: 13px;
  height: 13px;
  flex: 0 0 auto;
  margin-top: 1px;
  color: var(--muted);
}

.reclaimed {
  display: inline-flex;
  align-items: center;
  margin: var(--space-5) 0 0;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--success-border);
  border-radius: var(--radius-sm);
  background: var(--success-bg);
  color: var(--success-text);
  font-size: var(--role-value);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
}

.reclaimed .icon {
  width: 12px;
  height: 12px;
  color: var(--success);
}

.ctx-source {
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  color: var(--faint);
  /* ⚑ A LENGTH, so four rows cost the same after their values went up a step. */
  line-height: var(--ctx-line);
}

.ctx-source .row {
  display: flex;
  gap: var(--space-4);
}

.ctx-source .k {
  min-width: 66px;
  color: var(--muted);
  /* `field` — the name of a field, which is what this column is. */
  font-size: var(--role-field);
}

.ctx-source .v {
  min-width: 0;
  color: var(--text-soft);
  font-family: var(--font-mono);
  font-size: var(--role-value);
  overflow-wrap: anywhere;
}

.ctx-hist {
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
}

.ctx-hist .h {
  display: flex;
  align-items: center;
  color: var(--muted);
  font-size: var(--role-field);
  font-weight: var(--fw-bold);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}

.ctx-hist .tally {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--role-value);
  letter-spacing: 0;
  text-transform: none;
}

/* ⚑ **`526`'s lever.** The line box is a LENGTH, so a compaction row costs what it costs whatever
   size the text on it is — which is what let the jump affordance go up to `label` without the
   history getting taller. */
.hist-row {
  display: flex;
  width: 100%;
  align-items: center;
  line-height: var(--ctx-line);
  margin-top: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--wash-1);
  color: var(--text-soft);
  gap: var(--space-4);
  text-align: left;
}

.hist-row:hover:not(:disabled) {
  border-color: var(--accent-border);
  background: var(--wash-5);
}

.hist-row:disabled {
  color: var(--faint);
  cursor: default;
}

.hist-row .icon {
  width: 13px;
  height: 13px;
  color: var(--muted);
}

.hist-row .when {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: var(--role-meta);
}

.hist-row .amt {
  color: var(--faint);
  font-size: var(--role-value);
}

.hist-row .jump {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  color: var(--accent-text-soft);
  font-size: var(--role-label);
  font-weight: var(--fw-bold);
  gap: var(--space-2);
  white-space: nowrap;
}

.hist-row:disabled .jump {
  color: var(--faint);
}

.hist-row .jump .arrow {
  width: 11px;
  height: 11px;
  color: var(--accent);
}

.ctx-hist .none {
  margin: var(--space-3) 0 0;
  color: var(--faint);
  font-size: var(--role-prose);
}

.ctx-defer {
  padding: var(--space-6) var(--space-7);
}
</style>
