<script setup lang="ts">
import LoadingCards from './LoadingCards.vue'
import MarkdownWords from './MarkdownWords.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  NOBODY_HAS_WRITTEN_ONE,
  OWN_INSTRUCTIONS_CHARS,
  WHEN_SAVED_RULES_APPLY,
  WROTE_IT_MEANS,
  rulesChangeLabel,
  type InstructionUnread,
  type OwnInstructionsVersion,
  whatIsInForce,
  type AgentInstructionsReading,
} from '../../../shared/own-instructions'
import { agentName } from '../../../shared/runtime-ipc'
import type { RulesBaseline } from '../../../shared/agent-rules'
import type { AgentStore } from '../lib/agent-store'
import { useClientApi } from '../client-provider/injection'
import { fullTime, shortStamp } from '../lib/clock'
import { useAgentStore } from '../composables/useAgentStore'
import SheetEntry from './SheetEntry.vue'
import SheetTab from './SheetTab.vue'
import StandingRuleAsk from './StandingRuleAsk.vue'

/**
 * 🔴 **The editor `HO-063` gap 4 asked for — where a person writes rules that reach an agent at
 * every launch** (582, `HO-009` §2.2).
 *
 * ## ⛔ Why it is a component and not markup inside `CapabilitiesSheet`
 *
 * ⚠️ **That sheet has ONE Save button and its own refusal state**, and rules are a different
 * gesture — the same argument `433` made for keeping the provider choice off Save, and `558` for
 * the rename. ⛔ Folding a second write into that form would mean a press that half-succeeds, and
 * the sheet would have to draw a state that is neither saved nor unsaved.
 *
 * ⚑ **And it keeps the host sheet's diff to a mount**, which matters while another dispatch is in
 * this renderer (standing rule 23.1: a rail naming surfaces does not bound a dispatch that
 * restructures one).
 *
 * ## 🔴 What it does NOT do, and each is a ruling rather than a cut
 *
 * ⛔ **There is no edit and no delete.** `HO-009` §1.2 makes *what the rule used to be* the safety
 * property of this layer, so Save appends, Clear appends an empty version, and Restore appends an
 * old text forward. ⚠️ Every one of those is a dated, attributed row.
 *
 * ⛔ **It says when saved rules apply, once.** {@link WHEN_SAVED_RULES_APPLY} is the one place that
 * sentence lives: a sentence about WHEN a fact is read is itself a fact about the system.
 */
const props = withDefaults(
  defineProps<{
    /** The identity these rules belong to — folded, as every other slug on this sheet is. */
    profileSlug: string
    /**
     * ⚑ **Injectable for tests; the window's one store otherwise** — `CapabilitiesSheet`'s own
     * arrangement, and `538`'s rule: a component that reaches for a singleton cannot be driven.
     */
    store?: AgentStore
  }>(),
  { store: undefined },
)

const store = computed(() => props.store ?? useAgentStore())
const client = useClientApi()
const bridge = computed(() => client.sessions)

/**
 * 🔴 **712 · R41 (`707` GAP-5) — the agent that asked, NAMED** (`agentName`, over the roster this
 * store already holds). ⛔ It printed the slug. ⚠️ `identities?.` because a store that never loaded
 * one — a test's double — reads as a roster not landed yet, and `agentName` then answers its own
 * fallback.
 */
function named(slug: string): string {
  return agentName(slug, store.value.identities?.value?.identities ?? null)
}

/** The last reading, or `null` while nothing has arrived and when the read was refused. */
const reading = ref<AgentInstructionsReading | null>(null)
/**
 * ⛔ **Whether an answer has arrived at all** (086, and `AgentStore.loaded`'s rule one module over).
 * ⚠️ Null `reading` is three facts until this splits them: not asked, asked and refused, asked and
 * empty — and the third is the ORDINARY one for an agent nobody has written rules for.
 */
const asked = ref(false)
const draft = ref('')
const refusal = ref<string | null>(null)
const busy = ref(false)
type RulesPreview = RulesBaseline & { readonly currentText: string }
const editorBaseline = ref<RulesPreview>({ expectedVersion: 0, currentText: '' })

const inForce = computed(() => (reading.value === null ? null : whatIsInForce(reading.value.own)))
const history = computed(() => reading.value?.own.versions ?? [])
function historyAttribution(version: OwnInstructionsVersion): string {
  if (version.whoWroteIt === 'a-person') return 'You'
  const author = version.author?.name.trim() || version.author?.profile
  if (version.whoWroteIt === 'an-agent-direct') return author || 'An agent'
  if (version.whoWroteIt === 'an-agents-proposal') return `${author || 'An agent'}, you approved`
  const origin = WROTE_IT_MEANS[version.whoWroteIt]
  return author ? `${author}: ${origin}` : origin
}

/** What the tab shows: the rules, their editor, or their versions. */
const view = ref<'rules' | 'edit' | 'history'>('rules')
const opened = ref<number | null>(null)

function openEditor(): void {
  clearing.value = null
  view.value = 'edit'
}

function leaveEditor(): void {
  editorBaseline.value = baseline()
  draft.value = editorBaseline.value.currentText
  refusal.value = null
  clearing.value = null
  view.value = 'rules'
}

function openHistory(): void {
  restoring.value = null
  opened.value = null
  view.value = 'history'
}

function toggle(version: number): void {
  restoring.value = null
  opened.value = opened.value === version ? null : version
}

const waiting = computed(() => reading.value?.waiting ?? [])
/**
 * ⛔ **The draft differs from what is in force** — which is what makes Save mean something.
 *
 * ⚠️ **Compared against the TEXT and not against a dirty flag**, so typing a character and deleting
 * it again leaves the button off: a version whose text equals the one before it would be an audit
 * row recording that nothing happened, which is `a-true-mutation-measures-nothing` arriving in a
 * ledger a person reads.
 */
const changed = computed(() => draft.value !== (inForce.value?.text ?? ''))
const tooLong = computed(() => draft.value.length > OWN_INSTRUCTIONS_CHARS)
const versionDifference = computed(
  () => (inForce.value?.version ?? 0) - editorBaseline.value.expectedVersion,
)

const unread = ref<InstructionUnread | null>(null)
const reviewElement = ref<HTMLElement | null>(null)
const reviewCards = ref<
  readonly { version: OwnInstructionsVersion; before: string; personVersion: number | null }[]
>([])
const restoring = ref<{ version: OwnInstructionsVersion; baseline: RulesPreview } | null>(null)
const clearing = ref<RulesPreview | null>(null)
let profileEpoch = 0
let readSequence = 0
let readingSequence = 0
let unreadSequence = 0
let reviewSequence = 0
let observer: IntersectionObserver | null = null
let stopChanges: (() => void) | undefined

const unseen = computed(() =>
  history.value.filter(
    (one) =>
      one.whoWroteIt === 'an-agent-direct' &&
      one.version > (unread.value?.seenThrough ?? Number.MAX_SAFE_INTEGER),
  ),
)

function baseline(): RulesPreview {
  return { expectedVersion: inForce.value?.version ?? 0, currentText: inForce.value?.text ?? '' }
}

async function readUnread(epoch = profileEpoch): Promise<void> {
  const api = bridge.value
  if (!api) return
  const sequence = ++unreadSequence
  try {
    const value = await api.agentRulesUnread({ profileId: props.profileSlug })
    if (epoch === profileEpoch && sequence === unreadSequence) unread.value = value
  } catch {
    // A failed reading cannot acknowledge a change.
  }
}

async function read(mode: 'refresh' | 'keep-draft' | 'notice' = 'refresh'): Promise<void> {
  const epoch = profileEpoch
  const sequence = ++readSequence
  if (mode !== 'notice') readingSequence = sequence
  const answer = await store.value.instructionsFor(props.profileSlug)
  if (epoch !== profileEpoch || sequence < readingSequence) return
  if (answer !== null || mode !== 'notice') {
    readingSequence = sequence
    asked.value = true
    reading.value = answer
    if (
      answer !== null &&
      mode !== 'keep-draft' &&
      draft.value === editorBaseline.value.currentText
    ) {
      editorBaseline.value = baseline()
      draft.value = editorBaseline.value.currentText
    }
  }
  await readUnread(epoch)
}

watch(
  () => props.profileSlug,
  () => {
    profileEpoch++
    unreadSequence++
    reviewSequence++
    observer?.disconnect()
    reading.value = null
    asked.value = false
    unread.value = null
    reviewCards.value = []
    restoring.value = null
    clearing.value = null
    view.value = 'rules'
    opened.value = null
    busy.value = false
    refusal.value = null
    draft.value = ''
    editorBaseline.value = { expectedVersion: 0, currentText: '' }
    void read()
  },
  { immediate: true },
)

onMounted(() => {
  stopChanges = bridge.value?.onChanged?.((change) => {
    // A rules write is announced to agents; a rules request made or settled, to persons.
    if (change.what === 'agents' || change.what === 'persons') void read('notice')
  })
})

onBeforeUnmount(() => {
  profileEpoch++
  readSequence++
  unreadSequence++
  reviewSequence++
  observer?.disconnect()
  stopChanges?.()
})

async function save(
  text: string,
  broughtBack?: number,
  against = editorBaseline.value,
): Promise<void> {
  if (reading.value === null || busy.value) return
  const epoch = profileEpoch
  busy.value = true
  const result = await store.value.instruct(props.profileSlug, text, broughtBack, {
    expectedVersion: against.expectedVersion,
  })
  if (epoch !== profileEpoch) return
  refusal.value = result
  restoring.value = null
  clearing.value = null
  if (result === null) {
    // The write appends the next version of the submitted baseline.
    editorBaseline.value = { expectedVersion: against.expectedVersion + 1, currentText: text }
    draft.value = text
    if (view.value === 'edit') view.value = 'rules'
  }
  busy.value = false
  await read(result === null ? 'refresh' : 'keep-draft')
}

async function decide(askId: string, approve: boolean): Promise<void> {
  if (busy.value) return
  const epoch = profileEpoch
  const keepDraft = changed.value
  busy.value = true
  const ack = await store.value.decideInstruction(askId, approve)
  const result = ack.outcome === 'taken' ? null : ack.reason
  if (epoch !== profileEpoch) return
  refusal.value = result
  busy.value = false
  await read(result === null && !keepDraft ? 'refresh' : 'keep-draft')
}

async function replaceDraft(): Promise<void> {
  if (busy.value) return
  const epoch = profileEpoch
  busy.value = true
  await read('keep-draft')
  if (epoch !== profileEpoch) return
  busy.value = false
  if (reading.value !== null) {
    editorBaseline.value = baseline()
    draft.value = editorBaseline.value.currentText
    restoring.value = null
    clearing.value = null
    refusal.value = null
  }
}

function previewRestore(version: OwnInstructionsVersion): void {
  clearing.value = null
  restoring.value = { version, baseline: baseline() }
}

function previewClear(): void {
  restoring.value = null
  clearing.value = baseline()
}

async function restore(): Promise<void> {
  const selected = restoring.value
  if (selected) await save(selected.version.text, selected.version.version, selected.baseline)
}

async function undo(): Promise<void> {
  const api = bridge.value
  if (!api || inForce.value === null || busy.value) return
  const epoch = profileEpoch
  const profileId = props.profileSlug
  const expectedVersion = inForce.value.version
  busy.value = true
  try {
    const result = await api.undoAgentRules({ profileId, expectedVersion })
    if (epoch !== profileEpoch) return
    if (result === null) {
      refusal.value = 'Couldn’t undo. Check the latest rules, then retry.'
      await read('keep-draft')
    } else {
      readingSequence = ++readSequence
      reading.value = result
      draft.value = whatIsInForce(result.own)?.text ?? ''
      editorBaseline.value = baseline()
      refusal.value = null
      restoring.value = null
      clearing.value = null
      await read('notice')
    }
  } catch {
    if (epoch === profileEpoch) refusal.value = 'Couldn’t undo. Check the latest rules, then retry.'
  } finally {
    if (epoch === profileEpoch) busy.value = false
  }
}

async function reviewChanges(): Promise<void> {
  if (busy.value) return
  openHistory()
  const epoch = profileEpoch
  const sequence = ++reviewSequence
  const profileId = props.profileSlug
  await read('keep-draft')
  if (epoch !== profileEpoch || sequence !== reviewSequence) return
  const versions = history.value
  reviewCards.value = unseen.value.map((one) => {
    const previous = versions.find((candidate) => candidate.version < one.version)
    return {
      version: one,
      before: previous?.text ?? '',
      personVersion:
        previous &&
        (previous.whoWroteIt === 'a-person' || previous.whoWroteIt === 'an-agents-proposal')
          ? previous.version
          : null,
    }
  })
  observer?.disconnect()
  if (reviewCards.value.length === 0) return
  const throughVersion = reviewCards.value.reduce(
    (latest, card) => Math.max(latest, card.version.version),
    0,
  )
  await nextTick()
  const target = reviewElement.value
  const api = bridge.value
  if (
    !target ||
    !api ||
    epoch !== profileEpoch ||
    sequence !== reviewSequence ||
    typeof IntersectionObserver === 'undefined'
  )
    return
  observer = new IntersectionObserver((entries) => {
    if (
      epoch !== profileEpoch ||
      sequence !== reviewSequence ||
      !entries.some((entry) => entry.isIntersecting) ||
      document.visibilityState !== 'visible'
    )
      return
    observer?.disconnect()
    void api
      .markAgentRulesSeen({ profileId, throughVersion })
      .then((marked) => {
        if (epoch !== profileEpoch || !marked) return
        return readUnread(epoch)
      })
      .catch(() => {
        /* Keep the notice when acknowledgement could not be recorded. */
      })
  })
  observer.observe(target)
}
</script>

<template>
  <SheetTab class="own-instructions" data-cy="own-instructions">
    <LoadingCards v-if="!asked" :count="1" data-cy="own-instructions-loading" />
    <div v-else-if="reading === null" class="notice">
      <p data-cy="own-instructions-unreadable" role="alert">Couldn't load instructions.</p>
      <button type="button" @click="read()">Try again</button>
    </div>

    <template v-else-if="view === 'history'">
      <h3>Rules history</h3>
      <section
        v-if="reviewCards.length > 0"
        class="change-preview"
        data-cy="own-instructions-change-summary"
      >
        <article v-for="card in reviewCards" :key="card.version.version">
          <h4>{{ rulesChangeLabel(card.version) }} · version {{ card.version.version }}</h4>
          <p v-if="card.version.author" class="hint">
            {{ card.version.author.profile }} · {{ fullTime(card.version.writtenAt) }}
          </p>
          <p v-if="card.personVersion !== null" class="hint">
            This replaced your rules from version {{ card.personVersion }}.
          </p>
          <MarkdownWords
            class="hint"
            lead="Reason:"
            :text="card.version.said || 'No reason was recorded.'"
          />
          <p class="label">Before</p>
          <pre>{{ card.before || 'No rules' }}</pre>
          <p class="label">After</p>
          <pre>{{ card.version.text || 'No rules' }}</pre>
        </article>
        <span
          ref="reviewElement"
          class="review-end"
          data-cy="own-instructions-change-end"
          aria-hidden="true"
        ></span>
      </section>
      <p v-if="refusal" data-cy="own-instructions-refusal" role="alert">{{ refusal }}</p>
      <ul class="rows" data-cy="own-instructions-versions">
        <SheetEntry
          v-for="one in history"
          :key="one.version"
          :title="`Version ${one.version} · ${historyAttribution(one)}`"
          :meta="shortStamp(one.writtenAt)"
          :badge="one.version === inForce?.version ? 'In use' : ''"
          :line="one.said ?? ''"
          :open="opened === one.version"
          :data-cy="`own-instructions-version-${one.version}`"
          @toggle="toggle(one.version)"
        >
          <p
            v-if="one.broughtBack !== null"
            class="hint"
            :data-cy="`own-instructions-brought-back-${one.version}`"
          >
            Brought back version {{ one.broughtBack }}
          </p>
          <MarkdownWords
            v-if="one.said"
            class="hint"
            lead="It said:"
            :text="'“' + one.said + '”'"
          />
          <MarkdownWords v-if="one.text !== ''" class="version-text" :text="one.text" />
          <p v-else class="hint" :data-cy="`own-instructions-emptied-${one.version}`">
            This version took the rules away.
          </p>
          <template #actions>
            <button
              v-if="one.version === inForce?.version"
              type="button"
              data-cy="own-instructions-undo"
              :disabled="busy || changed || versionDifference !== 0 || !bridge"
              @click="undo"
            >
              Undo this change
            </button>
            <template v-else-if="restoring?.version.version === one.version">
              <span>Restore version {{ one.version }}?</span>
              <button
                type="button"
                class="primary"
                :disabled="busy"
                data-cy="own-instructions-restore-confirm"
                @click="restore"
              >
                Restore
              </button>
              <button type="button" :disabled="busy" @click="restoring = null">Cancel</button>
            </template>
            <button
              v-else
              type="button"
              :disabled="busy"
              :data-cy="`own-instructions-restore-${one.version}`"
              @click="previewRestore(one)"
            >
              Restore
            </button>
          </template>
        </SheetEntry>
      </ul>
      <p class="hint" data-cy="rules-who-can-edit">
        Only you and the agent that created this one can change rules.
      </p>
    </template>

    <template v-else-if="view === 'edit'">
      <section
        v-if="versionDifference > 0"
        class="change-preview"
        data-cy="own-instructions-newer-rules"
      >
        <p>Rules changed elsewhere. Your draft is kept.</p>
        <p class="label">Latest · version {{ inForce?.version ?? 0 }}</p>
        <pre>{{ inForce?.text || 'No rules' }}</pre>
        <button
          type="button"
          :disabled="busy"
          data-cy="own-instructions-reload"
          @click="replaceDraft"
        >
          Use the latest
        </button>
      </section>
      <textarea
        v-model="draft"
        data-cy="own-instructions-text"
        aria-label="Standing rules"
        :maxlength="OWN_INSTRUCTIONS_CHARS"
        :disabled="busy"
        placeholder="Rules this agent should follow, in every conversation."
      ></textarea>
      <p class="hint split">
        <span data-cy="own-instructions-when">{{ WHEN_SAVED_RULES_APPLY }}</span>
        <span data-cy="own-instructions-count"
          >{{ draft.length.toLocaleString('en-US') }} /
          {{ OWN_INSTRUCTIONS_CHARS.toLocaleString('en-US') }}</span
        >
      </p>
      <p v-if="refusal" data-cy="own-instructions-refusal" role="alert">{{ refusal }}</p>
    </template>

    <template v-else>
      <div v-if="unread?.unread" class="notice" data-cy="own-instructions-unread">
        <strong>New rule change</strong>
        <button
          type="button"
          :disabled="busy"
          data-cy="own-instructions-change-review"
          @click="reviewChanges"
        >
          See what changed
        </button>
      </div>
      <!-- Nothing an agent proposed is written until a person presses Approve. -->
      <ul v-if="waiting.length > 0" class="rows asks" data-cy="own-instructions-asks">
        <StandingRuleAsk
          v-for="one in waiting"
          :key="one.asked.askId"
          :why="one.asked.why"
          :text="one.asked.text"
          :cy="`own-instructions-ask-${one.asked.askId}`"
          :approve-cy="`own-instructions-approve-${one.asked.askId}`"
          :refuse-cy="`own-instructions-refuse-${one.asked.askId}`"
          why-cy="own-instructions-ask-why"
          :busy="busy"
          @decide="decide(one.asked.askId, $event)"
        >
          <template #who>
            <strong>{{ named(one.asked.proposedBy) }}</strong> asked to set these rules ·
            {{ fullTime(one.at) }}
          </template>
        </StandingRuleAsk>
      </ul>
      <p v-if="refusal" data-cy="own-instructions-refusal" role="alert">{{ refusal }}</p>
      <p v-if="history.length === 0" class="hint" data-cy="own-instructions-empty">
        {{ NOBODY_HAS_WRITTEN_ONE }}
      </p>
      <template v-else-if="inForce">
        <p class="hint" data-cy="own-instructions-in-force">
          Version {{ inForce.version }} · {{ shortStamp(inForce.writtenAt) }} ·
          {{ historyAttribution(inForce) }}
        </p>
        <MarkdownWords
          v-if="inForce.text !== ''"
          data-cy="own-instructions-current"
          :text="inForce.text"
        />
        <p v-else class="hint">No rules.</p>
      </template>
    </template>

    <template v-if="reading !== null" #actions>
      <template v-if="view === 'history'">
        <button type="button" class="start" data-cy="own-instructions-back" @click="view = 'rules'">
          ‹ Back
        </button>
      </template>
      <template v-else-if="view === 'edit'">
        <template v-if="clearing">
          <span class="start">Remove all rules?</span>
          <button
            type="button"
            class="danger"
            :disabled="busy"
            data-cy="own-instructions-clear-confirm"
            @click="save('', undefined, clearing)"
          >
            Remove
          </button>
          <button type="button" :disabled="busy" @click="clearing = null">Keep</button>
        </template>
        <template v-else>
          <button
            type="button"
            class="start"
            data-cy="own-instructions-clear"
            :disabled="busy || versionDifference !== 0 || (inForce?.text ?? '') === ''"
            @click="previewClear"
          >
            Remove rules
          </button>
          <button
            type="button"
            :disabled="busy"
            data-cy="own-instructions-cancel"
            @click="leaveEditor"
          >
            Cancel
          </button>
          <button
            type="button"
            class="primary"
            data-cy="own-instructions-save"
            :disabled="busy || !changed || tooLong || versionDifference !== 0"
            @click="save(draft)"
          >
            Save
          </button>
        </template>
      </template>
      <template v-else>
        <button
          v-if="history.length > 0"
          type="button"
          class="start"
          data-cy="own-instructions-history"
          @click="openHistory"
        >
          History
        </button>
        <button type="button" class="primary" data-cy="own-instructions-edit" @click="openEditor">
          Edit
        </button>
      </template>
    </template>
  </SheetTab>
</template>

<style scoped>
.change-preview {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel-2);
}
.change-preview h4 {
  margin: 0;
}
.change-preview article {
  min-width: 0;
}
.review-end {
  display: block;
  width: 1px;
  min-height: 1px;
}
.asks {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.version-text {
  padding-left: var(--space-6);
  border-left: var(--border-accent-width) solid var(--line-strong);
}
</style>
