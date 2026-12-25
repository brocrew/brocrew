<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CapabilityStatus } from '../../../shared/runtime-ipc'
import { ROLE_PROPERTIES } from '../lib/text-roles'
import { changeSet, diffBody, isNetUnchanged, scoped, totals, type ChangeRow } from '../lib/changes'
import { basenameOf } from '../lib/paths'
import { counted } from '../../../shared/count-words'
import type { TranscriptState } from '../lib/transcript'
import CardEmpty from './CardEmpty.vue'
import DiffBody from './DiffBody.vue'

/**
 * Files this conversation changed. Rows carry no diff text; the open row's diff is read on expand.
 */
const props = defineProps<{
  state: TranscriptState
  /** Supplies the revert note; the revert button is disabled regardless. */
  capability: CapabilityStatus | null
}>()

const scope = ref<'turn' | 'conversation'>('conversation')
/** One path, not a set, so opening a row closes the other. */
const expanded = ref<string | null>(null)

/** Clears expanded: a path outside the new scope would hide its diff, then reopen it unasked. */
function setScope(next: 'turn' | 'conversation'): void {
  if (scope.value === next) return
  scope.value = next
  expanded.value = null
}

const set = computed(() => changeSet(props.state))
const rows = computed(() => scoped(set.value, scope.value))
const sum = computed(() => totals(rows.value))
/** A conversation-wide count of approvals, so it is not shown on This turn. */
const showUndisclosed = computed(
  () => scope.value === 'conversation' && set.value.underDisclosed > 0,
)
const undisclosedLine = computed(() =>
  set.value.underDisclosed === 1
    ? '1 file change was approved'
    : `${set.value.underDisclosed} file changes were approved`,
)
const blank = computed(() => rows.value.length === 0 && !showUndisclosed.value)

function expandable(row: ChangeRow): boolean {
  return row.bodyReportId !== null
}

function toggle(row: ChangeRow): void {
  if (!expandable(row)) return
  expanded.value = expanded.value === row.path ? null : row.path
}

/** Null when the report's diff text was released (MAX_HELD_DIFF_REPORTS); the body then hides. */
const openDiff = computed(() => {
  const row = rows.value.find((entry) => entry.path === expanded.value)
  if (!row) return null
  const source = diffBody(props.state, row)
  return source === null ? null : { row, source }
})

const LETTER = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  touched: 'W',
} as const

/** Split off so a long path ellipsises on its directory and keeps its name. */
function dirOf(path: string): string {
  const name = basenameOf(path)
  const cut = path.lastIndexOf(name)
  return cut <= 0 ? '' : path.slice(0, cut)
}

/**
 * Separate reasons: this file's diff was too big, the report's diff budget went to earlier files,
 * or no diff is held.
 */
function whyClosed(row: ChangeRow): string {
  if (row.oversize) return 'large diff — open in editor'
  if (row.crowdedOut) return 'diff not kept — long report'
  return 'no diff reported'
}

/**
 * The tag goes in the title too, as it is nowrap in a row that can squeeze it. Keep it in step
 * with the template's tag; a dom test compares them.
 */
function rowTitle(row: ChangeRow): string {
  const tag =
    row.status === 'deleted'
      ? 'deleted'
      : isNetUnchanged(row)
        ? 'net unchanged'
        : expandable(row)
          ? null
          : whyClosed(row)
  return tag === null ? row.path : `${row.path} — ${tag}`
}

const banner = computed(() => {
  const row = openDiff.value?.row
  if (!row) return { text: '', level: 'quiet' as const }
  if (row.status === 'deleted')
    return {
      text: 'File deleted. Nothing to revert.',
      level: 'warn' as const,
    }
  if (isNetUnchanged(row))
    return {
      text: 'Changed, then reverted.',
      level: 'quiet' as const,
    }
  return { text: '', level: 'quiet' as const }
})

const why = computed(() => {
  const capability = props.capability
  if (!capability) return 'Reverting changes isn’t available in BroCrew.'
  return capability.state === 'available' ? (capability.note ?? '') : capability.reason
})

const bars = computed(() => {
  const out = new Map<string, number>()
  for (const row of rows.value) {
    if (row.added === undefined || row.removed === undefined) continue
    const total = row.added + row.removed
    if (total > 0) out.set(row.path, Math.round((row.added / total) * 100))
  }
  return out
})
</script>

<template>
  <section class="changes" data-cy="session-changes" :style="ROLE_PROPERTIES">
    <div v-if="!blank" class="head">
      <div class="summary">
        <span class="files" data-cy="changes-files">
          {{ counted(rows.length, 'file') }}
          <template v-if="showUndisclosed"> · {{ set.underDisclosed }} unknown </template>
        </span>
        <span class="agg" data-cy="changes-totals">
          <span v-if="sum.added" class="pos">+{{ sum.added }}</span>
          <span v-if="sum.removed" class="neg">−{{ sum.removed }}</span>
        </span>
      </div>
      <div class="scope" role="group" aria-label="Scope">
        <button
          type="button"
          :class="{ on: scope === 'turn' }"
          data-cy="changes-scope-turn"
          @click="setScope('turn')"
        >
          This turn
        </button>
        <button
          type="button"
          :class="{ on: scope === 'conversation' }"
          data-cy="changes-scope-conversation"
          @click="setScope('conversation')"
        >
          Whole conversation
        </button>
      </div>
    </div>

    <!-- Rows the provider named beyond the cap. Stated, never silently truncated (092 §4). -->
    <p v-if="set.dropped" class="observed" data-cy="changes-dropped">
      {{ set.dropped }} more {{ set.dropped === 1 ? 'file' : 'files' }} not listed.
    </p>

    <!-- ⛔ **Observations this conversation has stopped holding** (299 §2, from 297 finding 5).
         Reports, not files: what a window release let go of is exactly what can no longer be named,
         and a file count here would be invented. Before this dispatch the release took the whole
         log without a word, so the pane said "no file changes in this conversation" about a
         conversation that had demonstrably changed files. -->
    <p v-if="set.droppedReports" class="observed" data-cy="changes-released">
      {{ set.droppedReports }} earlier {{ set.droppedReports === 1 ? 'report' : 'reports' }}
      unavailable; some changes may be missing.
    </p>

    <CardEmpty
      v-if="blank"
      icon="#i-diff"
      :says="
        scope === 'turn' ? 'No file changes in this turn' : 'No file changes in this conversation'
      "
      data-cy="changes-empty"
    />

    <div v-else class="list">
      <div
        v-for="row in rows"
        :key="row.path"
        class="file"
        :class="{ open: expanded === row.path }"
      >
        <button
          class="row"
          type="button"
          :disabled="!expandable(row)"
          :data-cy="`changes-row-${row.path}`"
          :title="rowTitle(row)"
          @click="toggle(row)"
        >
          <svg
            class="icon bb-chevron"
            :class="{ open: expanded === row.path, hidden: !expandable(row) }"
          >
            <use href="#i-chevron" />
          </svg>
          <span class="st" :class="`st-${row.status}`" :title="row.status">{{
            LETTER[row.status]
          }}</span>
          <span class="path">
            <span class="cut-at-start"
              ><bdi class="dir" dir="ltr">{{ dirOf(row.path) }}</bdi></span
            >
            <span class="name">{{ basenameOf(row.path) }}</span>
          </span>
          <span class="meta">
            <span v-if="row.status === 'deleted'" class="tag deleted">deleted</span>
            <span v-else-if="isNetUnchanged(row)" class="tag">net unchanged</span>
            <template v-else>
              <span v-if="bars.has(row.path)" class="stat" data-cy="changes-stat">
                <i class="a" :style="{ width: `${bars.get(row.path)}%` }"></i>
                <i class="d" :style="{ width: `${100 - (bars.get(row.path) ?? 0)}%` }"></i>
              </span>
              <span v-if="row.added || row.removed" class="counts">
                <span v-if="row.added" class="pos">+{{ row.added }}</span>
                <span v-if="row.removed" class="neg">−{{ row.removed }}</span>
              </span>
              <span v-if="!expandable(row)" class="tag quiet">{{ whyClosed(row) }}</span>
            </template>
          </span>
        </button>
        <div v-if="openDiff?.row.path === row.path" class="body">
          <DiffBody
            :source="openDiff.source"
            :filename="row.path"
            :banner="banner.text"
            :banner-level="banner.level"
          />
        </div>
      </div>

      <!--
        §3 · a change we know happened and were not told the contents of. ⚠️ ONE row for however many
        there were, with no path and no count — the numbers are on the row deliberately as a COUNT of
        occurrences, which is a thing we observed, and not as file counts, which we did not.
      -->
      <div v-if="showUndisclosed" class="file">
        <div class="row partial" data-cy="changes-under-disclosed">
          <span></span>
          <span class="st unknown">?</span>
          <span class="path"><span class="name">content not reported</span></span>
        </div>
        <p class="partial-note" data-cy="changes-under-disclosed-note">
          {{ undisclosedLine }}; file names not reported.
        </p>
      </div>
    </div>

    <div class="defer">
      <button class="act" type="button" disabled data-cy="changes-revert">
        <svg class="icon"><use href="#i-revert" /></svg>
        Revert these changes…
      </button>
      <p class="why" data-cy="changes-revert-why">{{ why }}</p>
    </div>
  </section>
</template>

<style scoped>
.changes {
  display: flex;
  min-height: 0;
  flex-direction: column;
}

.card-empty {
  margin: var(--space-6);
}

.head {
  padding: var(--space-6) var(--space-7) var(--space-5);
  border-bottom: var(--border-width) solid var(--line);
}

/*
 * ⛔ **The ONE size on this tab that is not a role** (541), and it is listed as such:
 * `CHANGES_OFF_THE_SCALE` in `test/lib/drawer-tab-roles.ts` names it, the roster test requires it to be
 * strictly larger than `prose`, and the completeness walk counts it — an escape hatch that is
 * enumerated is not an escape hatch. ⚠️ **`--text-lg` is the scale's own *panel / section H2***;
 * the five roles stop at `prose` and none of them is a heading, so the alternatives were to shrink
 * the count a person reads first or to add a role three other surfaces would inherit.
 */
.summary {
  display: flex;
  align-items: baseline;
  color: var(--text);
  font-size: var(--type-reading);
  font-weight: var(--fw-semibold);
  gap: var(--space-4);
  letter-spacing: var(--tracking-tight);
}

.summary .files {
  font-variant-numeric: tabular-nums;
}

.agg {
  margin-left: auto;
  font: var(--fw-semibold) var(--role-value) / 1 var(--font-mono);
}

.pos {
  color: var(--success-text);
}

.neg {
  margin-left: var(--space-3);
  color: var(--danger-text);
}

.scope {
  display: inline-flex;
  margin-top: var(--space-5);
  padding: var(--space-1);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--wash-1);
  gap: var(--space-1);
}

.scope button {
  height: 22px;
  padding: 0 var(--space-5);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--muted);
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
}

.scope button.on {
  background: var(--accent-fill);
  color: var(--accent-text);
  box-shadow: inset 0 0 0 var(--border-width) var(--accent-border-weak);
}

.observed {
  margin: 0;
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--wash-1);
  color: var(--faint);
  font-size: var(--role-prose);
  line-height: 1.55;
}

.list {
  padding: var(--space-4) var(--space-5) var(--space-3);
}

.file {
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-sm);
}

.file + .file {
  margin-top: var(--space-1);
}

.file.open {
  border-color: var(--line);
  background: var(--wash-1);
}

.row {
  display: grid;
  width: 100%;
  align-items: center;
  padding: var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-soft);
  gap: var(--space-4);
  /* The name always keeps some room; beside it the notes wrap. */
  grid-template-columns: 14px 18px minmax(7em, 1fr) minmax(0, auto);
  text-align: left;
}

/* A row that doesn't open still says which file changed: it is to be read, not a switched-off button. */
.row:disabled {
  cursor: default;
  opacity: 1;
}

.row:hover:not(:disabled) {
  background: var(--wash-2);
}

.bb-chevron {
  color: var(--faint);
}

.bb-chevron.hidden {
  visibility: hidden;
}

.st {
  display: grid;
  width: 18px;
  height: 16px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  background: var(--wash-2);
  color: var(--muted);
  font: var(--fw-bold) var(--role-value) / 1 var(--font-mono);
  place-items: center;
}

.st-added {
  border-color: var(--success-border);
  background: var(--success-bg);
  color: var(--success);
}

.st-modified {
  border-color: var(--accent-border);
  background: var(--accent-fill);
  color: var(--accent-text);
}

.st-deleted {
  border-color: var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger);
}

/* `touched` and the unknown row share 081's dashed register — one vocabulary for "we don't know". */
.st-touched,
.st.unknown {
  border-style: dashed;
  background: transparent;
  color: var(--faint);
}

.path {
  display: flex;
  min-width: 0;
  align-items: baseline;
  overflow-x: hidden;
}

/* `rtl` puts the "…" at the start; the `bdi` inside keeps the path's own order. */
.cut-at-start {
  min-width: 0;
  flex: 0 100000 auto;
  overflow: hidden;
  direction: rtl;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dir {
  color: var(--faint);
  font-family: var(--font-mono);
  font-size: var(--role-meta);
}

/*
 * ⚠️ **541 · the size moved from `.path` onto the two spans, and that is not a tidy-up.** The
 * parent declared `--text-sm` and the NAME inherited it, so the name's size was a fact about its
 * container; ⛔ a roster entry for `.name` would then be measured on something no rule about names
 * had ever set. ⚑ Each half now declares its own role: the name is what the eye scans for
 * (`label`), the directory is where the file lives (`meta`) and is the half this pane sacrifices.
 */
.name {
  min-width: 0;
  overflow: hidden;
  color: var(--text-soft);
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file.open .name {
  color: var(--text);
}

.meta {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-4);
}

/*
 * The diffstat track is `--wash-3`, NOT `--wash-4` — 086's catch, repeated by 092 because it is easy
 * to get wrong twice: `--wash-4` has no light-scope value, so on paper it inherits a near-transparent
 * white and the track disappears.
 */
.stat {
  display: flex;
  width: 46px;
  height: 6px;
  overflow: hidden;
  border-radius: var(--radius-bar);
  background: var(--wash-3);
  gap: 1px;
}

.stat i {
  height: 100%;
  display: block;
}

.stat .a {
  background: var(--success);
}

.stat .d {
  background: var(--danger);
}

.counts {
  font: var(--fw-semibold) var(--role-value) / 1 var(--font-mono);
  white-space: nowrap;
}

.tag {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  background: var(--wash-1);
  color: var(--muted);
  font: var(--fw-semibold) var(--role-meta) / 1 var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag.deleted {
  border-color: var(--danger-border);
  color: var(--danger);
}

.tag.quiet {
  border-style: dashed;
  background: transparent;
  color: var(--faint);
}

.row.partial {
  color: var(--faint);
  grid-template-columns: 14px 18px minmax(0, 1fr);
}

.row.partial .name {
  color: var(--faint);
  font-style: italic;
  font-weight: var(--fw-medium);
}

.partial-note {
  margin: 0;
  padding: 0 var(--space-4) var(--space-4) var(--space-20);
  color: var(--faint);
  font-size: var(--role-prose);
  line-height: 1.5;
}

.body {
  padding: var(--space-3) var(--space-4) var(--space-4) 36px;
}

.defer {
  padding: var(--space-6) var(--space-7) var(--space-8);
  border-top: var(--border-width) solid var(--line);
  margin-top: auto;
}

.act {
  display: flex;
  width: 100%;
  height: 30px;
  align-items: center;
  justify-content: center;
  border: var(--border-width) dashed var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--wash-1);
  color: var(--faint);
  cursor: not-allowed;
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
  gap: var(--space-4);
}

.act .icon {
  width: 13px;
  height: 13px;
}

.why {
  margin: var(--space-4) 0 0;
  color: var(--faint);
  font-size: var(--role-prose);
  line-height: 1.55;
}
</style>
