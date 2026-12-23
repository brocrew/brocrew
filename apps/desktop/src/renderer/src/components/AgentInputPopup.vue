<script setup lang="ts">
import { tabDestination } from '../lib/tab-destination'
import { useProviderLabel } from '../composables/useProviderLabel'
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import type { Provider } from '../../../shared/runtime-ipc'
import type { WhatThisAgentWasGiven } from '../../../shared/what-this-agent-was-given'
import { WHEN_SAVED_RULES_APPLY } from '../../../shared/own-instructions'
import type { ProviderSnapshot } from '../../../shared/provider-snapshots'
import type { SessionInstructions } from '../../../shared/instruction-contracts'
import type {
  InstructionSourceResult,
  RevealResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import {
  argumentsOf,
  AUTHOR,
  launchWords,
  messagesOf,
  wrappersOf,
  NOT_YET,
  PLACEMENT_WORDS,
  shareWords,
  sizeWords,
  versionLineWords,
} from '../lib/agent-inputs'
import { requestTabs, SKILL_CUT, skillsNotShown, TRUST, type ReaderRow } from '../lib/request-order'
import { MODE_DIFFERS, modeDiffersFromCopy, settingRows } from '../lib/launch-settings'
import { useClientApi } from '../client-provider/injection'
import { fullTime } from '../lib/clock'
import { groupTokens } from '../lib/context-meter'
import { isCodeFault, readableError, readableSentence } from '../lib/session-record'
import type { TranscriptState } from '../lib/transcript'
import WhatTheModelGot from './WhatTheModelGot.vue'
import InstructionOverviewDisclosures from './InstructionOverviewDisclosures.vue'
import LaunchInstructionEvidence from './LaunchInstructionEvidence.vue'
import ErrorDetails from './ErrorDetails.vue'
import ListDialogShell from './ListDialogShell.vue'
import SessionTools from './SessionTools.vue'

/**
 * "What this agent receives": Overview, then one tab per position in the provider's request, in
 * the order the agent got it. Each tab is one reader whose parts fold in place, each with who
 * wrote it and where its text came from (`lib/request-order.ts`). A part the app does not record
 * yet is shown, saying so — never filled in.
 *
 * One read, `whatThisAgentWasGiven`, made when it opens and on "Read again", never on a timer;
 * the messages come from this window's transcript.
 */
const props = defineProps<{
  sessionId: string
  provider: Provider
  who: string
  profile: string | null
  /** This window's transcript of the conversation, for the messages. */
  state: TranscriptState | null
  /** Whether that transcript holds the conversation's start, so its first message is the first. */
  startLoaded: boolean
  instructions?: SessionInstructions
  relaunched?: boolean
  onReadInstruction?: (index: number) => Promise<InstructionSourceResult>
  onRevealPath?: (target: SessionPathTarget) => Promise<RevealResult>
}>()

const emit = defineEmits<{ close: [] }>()

/** `0` is Overview; the rest are the request's positions, in order. */
const tab = ref(0)
const id = useId()

function onTabKey(event: KeyboardEvent): void {
  const next = tabDestination(event.key, tab.value, labels.value.length)
  if (next === null) return
  event.preventDefault()
  const strip = event.currentTarget as HTMLElement
  tab.value = next
  // After the tabs re-render, so the strip scrolls to the tab that is now selected and focused.
  void nextTick(() => {
    const chosen = strip.querySelector<HTMLElement>(`[data-cy="input-tab-${String(next)}"]`)
    chosen?.focus()
    chosen?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
const client = useClientApi()
const given = ref<WhatThisAgentWasGiven | null>(null)
const givenWhy = ref<string | null>('Reading…')
/** A code fault's own words, kept under Details rather than in the sentence. */
const givenFault = ref<string | null>(null)
/** The press made last wins, not the read that answers last. */
let asked = 0
async function read(): Promise<void> {
  const mine = (asked += 1)
  givenWhy.value = given.value === null ? 'Reading…' : null
  givenFault.value = null
  try {
    const answer = await client.sessions.whatThisAgentWasGiven(props.sessionId)
    if (mine !== asked) return
    given.value = answer
    givenWhy.value = null
  } catch (error) {
    if (mine !== asked) return
    given.value = null
    tab.value = 0
    const fault = isCodeFault(error)
    givenWhy.value = fault
      ? 'Couldn’t read what it was given. Try Read again.'
      : `Couldn’t read what it was given: ${readableSentence(error)} Try Read again.`
    givenFault.value = fault ? readableError(error) : null
  }
}
onMounted(() => void read())

/** The window's own copy where it controls the conversation; else the one the read answers with. */
const instructions = computed(() => props.instructions ?? given.value?.instructions)

const when = (at: number): string => fullTime(at)

const messages = computed(() => messagesOf(props.state))
/** BroBot’s words around the messages, in tokens as the totals count them. */
const wrapperTokens = computed(() => Math.round(wrappersOf(messages.value) / 4))

const tabs = computed(() =>
  given.value === null ? [] : requestTabs(given.value, messages.value, props.startLoaded, when),
)
/** Overview, then the request's positions once the read says how its request is laid out. */
const labels = computed(() => ['Overview', ...tabs.value.map((one) => one.label)])
const shown = computed(() => (tab.value === 0 ? null : (tabs.value[tab.value - 1] ?? null)))

/* each row folds in place; "Open all" opens every row of the tab */
const opened = ref<ReadonlyMap<string, boolean>>(new Map())
watch(tab, () => {
  opened.value = new Map()
})
const isOpen = (row: ReaderRow): boolean => opened.value.get(row.key) ?? row.open
function setOpen(row: ReaderRow, open: boolean): void {
  if (isOpen(row) === open) return
  opened.value = new Map(opened.value).set(row.key, open)
}
const rowsShown = computed(() =>
  (shown.value?.items ?? []).filter((one): one is ReaderRow => one.kind === 'row'),
)
const allOpen = computed(
  () => rowsShown.value.length > 0 && rowsShown.value.every((row) => isOpen(row)),
)
const stream = ref<HTMLElement | null>(null)
/** Opens or folds every row, and on opening every fold inside them too, so the tab reads through. */
async function openAll(): Promise<void> {
  const open = !allOpen.value
  opened.value = new Map(rowsShown.value.map((row) => [row.key, open]))
  if (!open) return
  await nextTick()
  for (const inner of stream.value?.querySelectorAll<HTMLDetailsElement>('details.nested') ?? [])
    inner.open = true
}

const providerLabel = useProviderLabel()
const snapshot = computed<ProviderSnapshot | null>(
  () => given.value?.providerParts.snapshot ?? null,
)
const copyNotice = computed(() =>
  snapshot.value
    ? `Stored copy from ${providerLabel(props.provider) || 'the provider'} ${snapshot.value.version}, not this launch.${given.value && modeDiffersFromCopy(given.value) ? ` ${MODE_DIFFERS}` : ''}`
    : null,
)
const settings = computed(() => settingRows(given.value?.launchSettingDisplay))
const versionLine = computed(() =>
  versionLineWords(providerLabel(props.provider), given.value?.providerParts.version ?? null),
)
</script>

<template>
  <!-- The host is the dialog (`OverlayHost`'s `role="dialog"`); this is a labelled region in it. -->
  <ListDialogShell
    class="input-popup left-lane"
    title-id="input-popup-title"
    data-cy="input-popup"
    data-subject="agent"
    @close="emit('close')"
  >
    <template #title>Instructions, memory and tools</template>
    <template #subtitle>
      <p class="popup-who">
        <span data-cy="input-popup-who">{{ props.who }}</span>
        <span v-if="props.profile" class="bb-chip bb-chip--accent">{{ props.profile }}</span>
        <span class="popup-version" data-cy="input-popup-version">{{ versionLine }}</span>
      </p>
    </template>
    <template #actions>
      <button
        type="button"
        class="bb-button bb-button--quiet"
        data-cy="input-popup-refresh"
        @click="read"
      >
        Read again
      </button>
    </template>

    <div
      class="bb-tabs popup-tabs"
      role="tablist"
      aria-label="What it receives, in the order it gets it"
      @keydown="onTabKey"
    >
      <button
        v-for="(label, index) in labels"
        :key="label"
        :id="`${id}-tab-${index}`"
        class="bb-tab"
        type="button"
        role="tab"
        :aria-selected="tab === index"
        :aria-controls="`${id}-panel`"
        :tabindex="tab === index ? 0 : -1"
        :data-cy="`input-tab-${String(index)}`"
        :data-position="tabs[index - 1]?.key"
        @click="tab = index"
      >
        <span v-if="index > 0" class="tab-number">{{ index }}</span>
        {{ label }}
      </button>
    </div>

    <div
      :id="`${id}-panel`"
      class="popup-body"
      role="tabpanel"
      :aria-labelledby="`${id}-tab-${tab}`"
      tabindex="0"
      data-cy="input-popup-body"
    >
      <template v-if="given === null">
        <p class="not-yet" data-cy="input-popup-why">{{ givenWhy }}</p>
        <ErrorDetails v-if="givenFault" :detail="givenFault" />
      </template>

      <!-- Overview -->
      <template v-else-if="tab === 0">
        <p class="launch" data-cy="input-launch">
          {{ launchWords(given.launch, when) }} {{ PLACEMENT_WORDS[given.placement] }}
        </p>
        <div class="intro">
          <div>
            <h3 class="bb-heading">The context behind a reply</h3>
          </div>
        </div>
        <div class="totals" data-cy="input-totals">
          <div class="bb-card total">
            <strong>≈{{ groupTokens(given.size.brobot.tokens) }}</strong
            ><span>BroCrew’s words</span>
          </div>
          <div class="bb-card total" data-cy="input-total-wrappers">
            <strong>≈{{ groupTokens(wrapperTokens) }}</strong
            ><span>This app’s words in messages</span>
          </div>
          <div class="bb-card total">
            <strong>≈{{ groupTokens(given.size.otherFiles.tokens) }}</strong
            ><span>Other files</span>
          </div>
          <!-- the tools as the total counts them; their whole definitions beside. -->
          <div class="bb-card total" data-cy="input-total-tools">
            <strong>≈{{ groupTokens(given.size.toolsInEveryRequest.tokens) }}</strong
            ><span>BroCrew’s tools</span>
            <span
              v-if="given.size.toolsInEveryRequest.tokens !== given.size.tools.tokens"
              class="bb-caption bb-muted"
              data-cy="input-total-tools-note"
              >Tool names only. Full definitions: about
              {{ groupTokens(given.size.tools.tokens) }} tokens.</span
            >
          </div>
          <div class="bb-card total" data-cy="input-total-other-tools">
            <strong>{{
              given.size.otherServersToolsInEveryRequest === null
                ? '—'
                : `≈${groupTokens(given.size.otherServersToolsInEveryRequest.tokens)}`
            }}</strong
            ><span>Other servers’ tools</span>
            <span
              v-if="given.size.otherServersToolsWhy"
              class="bb-caption bb-muted"
              data-cy="input-total-other-tools-why"
              >{{ given.size.otherServersToolsWhy }}</span
            >
          </div>
          <div class="bb-card total">
            <strong>≈{{ groupTokens(given.size.memoryInEveryRequest.tokens) }}</strong
            ><span>Memory in every request</span>
          </div>
          <div class="bb-card total">
            <strong>{{
              given.size.provider === null ? '—' : `≈${groupTokens(given.size.provider.tokens)}`
            }}</strong
            ><span>The provider’s own</span>
          </div>
        </div>
        <div class="bb-card share" data-cy="input-share">
          <p class="share-head">
            <strong>All of it: ≈{{ groupTokens(given.size.total.tokens) }} tokens</strong>
            <span class="bb-muted" data-cy="input-share-words">{{
              given.size.contextWindow === null
                ? given.size.contextWindowWhy
                : `${shareWords(given.size.contextWindow.share)} of a ${groupTokens(given.size.contextWindow.tokens)}-token window`
            }}</span>
          </p>
          <div v-if="given.size.contextWindow" class="bb-meter">
            <span
              :style="{
                width: `${Math.min(100, given.size.contextWindow.share * 100).toFixed(2)}%`,
              }"
            ></span>
          </div>
          <p class="bb-caption bb-muted">
            {{ sizeWords(given.size.total) }}; tokens estimated.
            {{ given.size.provider === null ? 'Provider’s own parts not counted yet.' : '' }}
          </p>
        </div>
        <details class="bb-disclosure nested" open data-cy="input-settings">
          <summary><strong>Settings that change the provider’s text</strong></summary>
          <div class="bb-disclosure-body settings">
            <div class="setting" data-cy="input-own-instructions">
              <strong>Own instructions</strong>
              <span v-if="given.ownInstructions.used" data-cy="input-own-used">
                {{ given.launch.recorded ? 'This launch used' : 'Its next start would use' }}
                version {{ given.ownInstructions.used.version }}:
                {{ given.ownInstructions.used.whoWroteItMeans }},
                {{ when(given.ownInstructions.used.writtenAt) }}.
                <template v-if="given.ownInstructions.changedSinceLaunch">{{
                  WHEN_SAVED_RULES_APPLY
                }}</template>
              </span>
              <span v-else>{{
                given.launch.recorded
                  ? 'No own instructions at launch.'
                  : 'No saved instructions for next start.'
              }}</span>
            </div>
            <div
              v-if="given.ownNotesVersion != null"
              class="setting"
              data-cy="input-own-notes-version"
            >
              <strong>Own notes version</strong>
              <span>{{ given.ownNotesVersion }}</span>
            </div>
            <div class="setting" data-cy="input-memory-at-launch">
              <strong>Memory</strong>
              <span v-if="given.memory.atLaunch.length === 0">{{
                given.launch.recorded
                  ? 'There was no memory file at its launch.'
                  : 'Its launch kept no record, so what was there then is not known.'
              }}</span>
              <span v-else
                >Kept with its launch:
                <span v-for="one in given.memory.atLaunch" :key="one.path" class="launch-memory"
                  ><span class="bb-mono">{{ one.path }}</span>
                  <span class="bb-muted">{{ groupTokens(one.bytes) }} bytes</span></span
                ></span
              >
            </div>
            <div
              v-for="one in settings"
              :key="one.key"
              class="setting"
              data-cy="input-setting"
              :data-key="one.key"
            >
              <strong>{{ one.label }}</strong>
              <span>
                {{ one.words }}
                <span v-for="line in one.lines" :key="line" class="bb-mono setting-line">{{
                  line
                }}</span>
              </span>
            </div>
            <div v-if="settings.length === 0" class="setting" data-cy="input-setting">
              <strong>Launch settings</strong>
              <span class="bb-muted">{{ TRUST.notRecorded }}</span>
            </div>
          </div>
        </details>
      </template>

      <!-- A position in the request: one reader, its parts in the order they were sent -->
      <template v-else-if="shown">
        <div class="intro">
          <div>
            <h3 class="bb-heading" data-cy="input-tab-heading">
              {{ shown.number }} · {{ shown.label }}
            </h3>
            <p v-if="shown.intro" class="bb-muted">{{ shown.intro }}</p>
          </div>
          <button
            v-if="rowsShown.length > 0"
            type="button"
            class="bb-button bb-button--quiet"
            data-cy="input-open-all"
            @click="openAll"
          >
            {{ allOpen ? 'Fold all' : 'Open all' }}
          </button>
        </div>
        <template v-if="shown.copyNotice">
          <p v-if="copyNotice" class="note">{{ copyNotice }}</p>
          <template v-else>
            <p v-if="given.providerParts.why" class="not-yet">{{ given.providerParts.why }}</p>
            <p class="not-yet" data-cy="input-provider-prompt">
              Its system prompt, context and built-in tools: {{ NOT_YET.toLowerCase() }}
            </p>
          </template>
        </template>
        <p v-if="shown.items.length === 0" class="not-yet" data-cy="input-tab-empty">
          No message has reached it in this window yet.
        </p>
        <div v-else ref="stream" class="stream" data-cy="input-stream">
          <template v-for="item in shown.items" :key="item.key">
            <div v-if="item.kind === 'join'" class="join" data-cy="input-join">{{ item.text }}</div>
            <div v-else-if="item.kind === 'boundary'" class="boundary" data-cy="input-boundary">
              {{ item.text }}
            </div>
            <details
              v-else-if="item.kind === 'row'"
              class="part"
              :open="isOpen(item)"
              data-cy="input-part"
              :data-key="item.key"
              @toggle="setOpen(item, ($event.target as HTMLDetailsElement).open)"
            >
              <summary>
                <span class="chev" aria-hidden="true">›</span>
                <span class="index">{{ item.index }}</span>
                <span class="title" data-cy="input-part-title">{{ item.title }}</span>
                <span class="labels">
                  <span v-if="item.author" class="who" data-cy="input-part-author">{{
                    item.author
                  }}</span>
                  <span class="trust" data-cy="input-part-trust">{{ item.trust }}</span>
                </span>
              </summary>
              <div v-if="isOpen(item)" class="part-body">
                <template v-for="(piece, at) in item.pieces" :key="at">
                  <pre v-if="piece.kind === 'text'" class="reader">{{ piece.text }}</pre>
                  <div v-else-if="piece.kind === 'join'" class="join inner">{{ piece.text }}</div>
                  <div v-else-if="piece.kind === 'boundary'" class="boundary inner">
                    {{ piece.text }}
                  </div>
                  <p v-else-if="piece.kind === 'label'" class="piece-label">
                    <span class="who">{{ piece.author }}</span>
                    <span class="trust">{{ piece.trust }}</span>
                  </p>
                  <p v-else-if="piece.kind === 'missing'" class="missing">{{ piece.text }}</p>
                  <pre
                    v-else-if="piece.kind === 'namespace'"
                    class="reader"
                    data-cy="input-tools-namespace"
                    >{{ piece.text }}</pre>
                  <p
                    v-else-if="piece.kind === 'varies'"
                    class="varies"
                    data-cy="input-provider-varies"
                  >
                    Differs from one agent to another: {{ piece.text }}
                  </p>
                  <p v-else-if="piece.kind === 'notice'" class="bb-notice" :data-cy="piece.cy">
                    {{ piece.text }}
                  </p>
                  <template v-else-if="piece.kind === 'tools'">
                    <details
                      v-for="one in piece.tools"
                      :key="one.name"
                      class="bb-disclosure nested"
                      data-cy="input-provider-tool"
                    >
                      <summary>
                        <strong class="bb-mono">{{ one.name }}</strong>
                      </summary>
                      <div class="bb-disclosure-body">
                        <pre class="reader">{{ one.text }}</pre>
                      </div>
                    </details>
                  </template>
                  <details
                    v-else-if="piece.kind === 'whole'"
                    class="bb-disclosure nested"
                    data-cy="input-part-whole"
                  >
                    <summary>
                      <strong>{{ piece.title }}</strong>
                    </summary>
                    <div class="bb-disclosure-body">
                      <pre class="reader">{{ piece.text }}</pre>
                    </div>
                  </details>
                  <div v-else-if="piece.kind === 'section'" class="section" data-cy="input-section">
                    <p class="section-head">
                      <strong>{{ piece.heading }}</strong>
                      <span class="bb-chip" data-cy="input-section-how">{{ piece.how }}</span>
                      <span
                        v-if="piece.author"
                        class="bb-caption bb-muted"
                        data-cy="input-section-author"
                        >{{ piece.author }}</span
                      >
                    </p>
                    <pre class="reader">{{ piece.text }}</pre>
                  </div>
                  <template v-else-if="piece.kind === 'brobot-tools'">
                    <p class="bb-caption bb-muted" data-cy="input-tools-deferral">
                      {{ given.tools.deferral.says }}
                    </p>
                    <p
                      v-if="given.tools.changedSinceLaunch"
                      class="bb-notice"
                      data-cy="input-tools-changed"
                    >
                      Tools changed since launch. Showing the current list.
                    </p>
                    <details
                      v-for="one in given.tools.list"
                      :key="one.name"
                      class="bb-disclosure nested"
                      data-cy="input-tool"
                    >
                      <summary>
                        <strong class="bb-mono">{{ one.name }}</strong>
                        <span class="bb-caption bb-muted"
                          >≈{{ groupTokens(one.size.tokens) }} tokens</span
                        >
                      </summary>
                      <div class="bb-disclosure-body">
                        <pre class="reader">{{ one.description }}</pre>
                        <table v-if="argumentsOf(one.parameters)?.length" class="params">
                          <thead>
                            <tr>
                              <th>Argument</th>
                              <th>Type</th>
                              <th>Needed</th>
                              <th>What it is</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr v-for="param in argumentsOf(one.parameters)" :key="param.name">
                              <td class="bb-mono">{{ param.name }}</td>
                              <td class="bb-mono">{{ param.valueType }}</td>
                              <td>{{ param.required ? 'yes' : 'no' }}</td>
                              <td>{{ param.description }}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </template>
                  <div v-else-if="piece.kind === 'skills'" class="skills" data-cy="input-skills">
                    <p class="skills-head">
                      <strong>{{ piece.heading ?? 'Skills it has' }}</strong>
                      <span class="labels">
                        <span class="who">{{ piece.author ?? AUTHOR.provider }}</span>
                        <span class="trust">{{ piece.listedBy }}</span>
                      </span>
                    </p>
                    <p class="bb-caption bb-muted">In every request.</p>
                    <p v-if="piece.none" class="not-yet" data-cy="input-skills-none">
                      {{ piece.none }}
                    </p>
                    <div
                      v-for="skill in piece.skills"
                      :key="skill.path ?? skill.name"
                      class="skill"
                      data-cy="input-skill"
                    >
                      <p class="skill-head">
                        <strong class="bb-mono">{{ skill.name }}</strong>
                        <span v-if="skill.scope" class="bb-chip">{{ skill.scope }}</span>
                      </p>
                      <p v-if="skill.description" class="skill-description">
                        {{ skill.description }}
                      </p>
                      <p v-if="skill.descriptionMayBeCut" class="bb-caption bb-muted">
                        {{ SKILL_CUT }}
                      </p>
                      <p v-if="skill.path" class="bb-caption skill-path">
                        <span class="bb-mono">{{ skill.path }}</span>
                        <span class="bb-muted">Only when opened.</span>
                      </p>
                    </div>
                    <p v-if="piece.dropped > 0" class="not-yet" data-cy="input-skills-dropped">
                      {{ skillsNotShown(piece.dropped) }}
                    </p>
                  </div>
                  <template v-else-if="piece.kind === 'servers'">
                    <div
                      v-for="server in given.externalServers"
                      :key="server.name"
                      class="bb-card server"
                      data-cy="input-tools-server"
                    >
                      <p class="bb-label">{{ server.name }}</p>
                      <p class="bb-caption bb-muted">{{ server.deferral.says }}</p>
                      <p v-if="server.tools" class="bb-caption bb-mono">
                        {{ server.tools.join(' · ') }}
                      </p>
                      <p v-else class="not-yet">The provider reported no tool names for it.</p>
                      <p class="not-yet">Their descriptions: {{ NOT_YET.toLowerCase() }}</p>
                    </div>
                  </template>
                  <WhatTheModelGot
                    v-else-if="piece.kind === 'message'"
                    :words="piece.message.words"
                    :sent="piece.message.sent"
                    :attached="piece.message.attached"
                    :together="piece.message.together"
                    :why="piece.message.why"
                    :ordinal="piece.message.ordinal"
                    :go-ahead="piece.message.goAhead"
                  />
                </template>
              </div>
            </details>
          </template>
        </div>
        <p v-for="line in shown.foot" :key="line" class="note" data-cy="input-tab-foot">
          {{ line }}
        </p>
      </template>

      <!-- The tools the conversation reports having: in the Tools tab beside the ones its launch
           sent, and on its own while what it was given is still being read or could not be. -->
      <SessionTools
        v-if="props.state?.tools && (given === null || shown?.key === 'tools')"
        :tools="props.state.tools"
      />

      <InstructionOverviewDisclosures
        v-if="tab === 0 && (instructions || given)"
        :reported-files="instructions?.provider"
        :provider-parts="given?.providerParts"
        :copy-notice="copyNotice"
        :on-read-instruction="props.onReadInstruction"
        :on-reveal-path="props.onRevealPath"
      />
      <LaunchInstructionEvidence
        v-if="
          instructions &&
          (given === null || shown?.key === 'system-prompt' || shown?.key === 'files-and-folder')
        "
        :instructions="instructions"
        :relaunched="props.relaunched"
      />
    </div>

    <footer class="popup-foot bb-caption bb-muted">
      <span>Labels aren't part of the sent text.</span>
      <span>Esc to close</span>
    </footer>
  </ListDialogShell>
</template>

<style scoped src="./AgentInputPopup.css"></style>
