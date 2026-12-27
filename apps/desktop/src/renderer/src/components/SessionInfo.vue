<script setup lang="ts">
import CopyButton from './CopyButton.vue'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { processMemoryWords } from '../lib/process-memory'
import { fileManagerHere } from '../lib/this-computer'
import { computed, ref, watch } from 'vue'
import type {
  AgentIdentity,
  ConfigFileResult,
  CreatedSession,
  RevealResult,
  SessionPathTarget,
  SessionRef,
} from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'
import { useDiskFileReading } from '../composables/useDiskFileReading'
import { readableError, whereItCameFrom } from '../lib/session-record'
import DiskFileRow from './DiskFileRow.vue'
import FolderButton from './FolderButton.vue'
import WhatThisIs from './WhatThisIs.vue'
import { PROFILE_OWNS } from '../lib/profile-words'
import {
  ANOTHER_CALLER_IS_ON_IT,
  ANOTHER_CALLER_MAY_REACH_IN,
  HOW_THESE_GRANTS_END,
  KEPT_BEYOND_IT_SAYS,
  KEPT_BEYOND_THIS_CONVERSATION,
  NOT_ASKED_AGAIN,
  keptAndWhere,
  notKeptHere,
  type KeptHere,
} from '../lib/standing-grants'
import { SUBJECT_WORDS } from '../lib/what-survives-the-conversation'

/**
 * The drawer's Info tab: what ends with this conversation, and what the agent keeps on disk.
 * Reveal and Open send a row target or a file name, never a path; main looks the path up.
 */
const props = defineProps<{
  session: CreatedSession
  /** Null until the provider announces it. */
  sessionRef: SessionRef | null
  onRevealPath?: (target: SessionPathTarget) => Promise<RevealResult>
  onReadConfigFile?: (name: string) => Promise<ConfigFileResult>
  identities?: readonly AgentIdentity[] | null
  /**
   * Always-allow grants kept in this conversation; drawn in the agent's group because they outlive
   * it.
   */
  kept?: readonly KeptHere[]
}>()

const emit = defineEmits<{
  refreshConfig: []
  /** ConversationPane hosts the sheet (overlays.inputsFor), so this is an event, not an overlay. */
  openInstructions: []
}>()

const config = computed(() => props.session.config)
const kept = computed(() => props.kept ?? [])
const grants = computed(() => notKeptHere(props.session.blanketGrants, kept.value).join(' · '))

const cast = useWhoCalledWhom()
const memory = computed(() => {
  const bytes = cast.processMemory.value.get(props.session.sessionId)
  return bytes === undefined ? null : processMemoryWords(bytes)
})

const open = ref<Set<string>>(new Set())

function toggle(row: string): void {
  const next = new Set(open.value)
  if (!next.delete(row)) next.add(row)
  open.value = next
}

const revealRefusal = ref<{ row: string; reason: string } | null>(null)
const { reading, clearReading, toggleReading } = useDiskFileReading(() => props.onReadConfigFile)

const REVEAL_WORDS: Record<string, string> = {
  'no-path': 'this session has no such path',
  gone: 'there is nothing there any more',
}

/**
 * No :key up the mount chain, so this component is reused across conversations; reset on a
 * session change. Keyed on the id because the session object is replaced on every liveness message.
 */
watch(
  () => props.session.sessionId,
  () => {
    open.value = new Set()
    revealRefusal.value = null
    // Also drop reads and reveals still in flight, so A's answer cannot land under B's row.
    clearReading()
    revealed += 1
  },
)

let revealed = 0

async function reveal(row: string, target: SessionPathTarget): Promise<void> {
  const ask = props.onRevealPath
  if (!ask) return
  revealRefusal.value = null
  // The press made last wins, and a conversation change forgets the presses before it.
  const mine = (revealed += 1)
  try {
    const said = await ask(target)
    if (!said.ok && mine === revealed) revealRefusal.value = { row, reason: said.reason }
  } catch (cause) {
    if (mine === revealed) revealRefusal.value = { row, reason: readableError(cause) }
  }
}

/**
 * A re-read can drop the open file, and its Open button with it; close the paper and drop the read.
 */
watch(
  () => config.value.files.map((file) => `${file.name}:${file.exists}`).join('\n'),
  () => {
    const open = reading.value
    if (open === null) return
    if (!config.value.files.some((file) => file.name === open.key && file.exists)) {
      clearReading()
    }
  },
)

const fileManager = fileManagerHere()
</script>

<template>
  <!-- 🔴 **An INDEX since `527`, and the grouping is the ruling** (`HO-050` §1.1).

       ⛔ **It was one `<dl>` with the conversation's working directory four rows above the agent's
       memory.** *"A surface that shows them together teaches the wrong model."* ⚑ **The
       fix is not a reorder** — two rows in a list are still one list — **it is two headed groups,
       each saying what its own lifetime IS**, because *"the grouping in the index is where the
       distinction gets taught."*

       ⚠️ **The index may list both; the surfaces may not mix them.** Both groups are here, which
       the ruling allows in as many words, and each one carries `data-subject` so the rail is an
       assertion rather than a convention — see `what-survives-the-conversation.ts`. -->
  <div class="session-info" data-cy="session-info">
    <button
      class="index-entry"
      type="button"
      data-cy="told-index"
      data-subject="agent"
      @click="emit('openInstructions')"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-book" /></svg>
      <span data-cy="told-index-title">Instructions, memory and tools</span>
      <svg class="icon go" aria-hidden="true"><use href="#i-arrow" /></svg>
    </button>
    <!-- ⛔ **Everything here dies with the conversation**, and `HO-009` §5 names the first row by
         name: *cwd is a property of the session*. -->
    <section class="group" data-cy="session-subject-conversation" data-subject="conversation">
      <h3 class="group-title">{{ SUBJECT_WORDS.conversation.title }}</h3>
      <p class="group-says">{{ SUBJECT_WORDS.conversation.says }}</p>
      <dl>
        <dt class="wide">Working folder</dt>
        <dd>
          <div class="line">
            <span class="path" data-cy="session-cwd">{{ session.cwd }}</span>
            <FolderButton
              v-if="props.onRevealPath && session.cwd"
              :title="'Show the working folder in ' + fileManager"
              :aria-label="'Show the working folder in ' + fileManager"
              class="info-action"
              data-cy="info-reveal-cwd"
              @click="reveal('cwd', { of: 'cwd' })"
            />
            <CopyButton
              v-if="session.cwd"
              :key="JSON.stringify([session.sessionId, session.cwd])"
              icon
              :text="session.cwd"
              label="Copy the working folder path"
              refused="Select the path and copy it."
              class="info-action"
              data-cy="info-copy-cwd"
            />
          </div>
          <!-- 🔴 **357's one required change, and it is a LABEL rather than a path** (356 §3). The
               instruction files a provider finds on this chain are the PROJECT's — *"it must never be
               presented as proof that the selected profile owns it"* — and the row that names the
               directory is where that belongs, because the directory is the reason. -->
          <WhatThisIs row="cwd" label="About the working folder" :open="open" @toggle="toggle">
            Working folder. Instruction files found here are the project's.
          </WhatThisIs>
          <div v-if="revealRefusal?.row === 'cwd'" class="absent" data-cy="info-refusal">
            {{ REVEAL_WORDS[revealRefusal.reason] ?? revealRefusal.reason }}
          </div>
        </dd>

        <!-- 🔴 **529 · what this conversation does when you are not the one asking** (`HO-050`
             §1.2). ⛔ **Two ROWS in the index's own idiom**, not a block of their own: a value on
             the line and the sentence behind a *what this is*, which is `356 §1`'s rule for this
             panel. ⚑ Both are the conversation's: neither outlives it.
             ⚠️ **Absent when there is nothing to say**, which is the ordinary conversation. -->
        <!-- 🔴 739 · `730` F-1 — *not asked again*, and without what was KEPT here (the agent's
             group lists that). -->
        <template v-if="grants !== ''">
          <dt>{{ NOT_ASKED_AGAIN }}</dt>
          <dd>
            <!-- ⚠️ **Listed, not managed — and that is a limit, not an oversight.** `079` said
                 grants are "managed in Controls", but nothing in this app can take one back: a
                 session grant is a set inside the adapter, and there is no revoke on the handle,
                 in the IPC, or in either provider's protocol. ⛔ **Which is exactly why the row is
                 HERE since 529** — a thing you can only read is not a control. -->
            <span class="granted" data-cy="info-grants">{{ grants }}</span>
            <WhatThisIs row="grants" :open="open" @toggle="toggle">
              {{ HOW_THESE_GRANTS_END }}
            </WhatThisIs>
          </dd>
        </template>

        <!-- 🔴 **Who else can give this conversation work** (`349`, HO-006 §4.5).
             ⚠️ **It states and does not offer**: there is no way to revoke a commanding
             relationship — `commandedBy` is `readonly` on the slot and the only thing that ends
             it is the conversation — so a button here would be a control that cannot do what it
             says.
             ⚑ **D-017b · drawn whether or not anything runs it**: a message from that caller starts
             it, so the capability is there either way.
             ⚑ **The line says a caller EXISTS and the fold says what it may do**, and the line
             names no verb on purpose — `395` corrected this copy once for reading as a complete
             list of what a commander can do. The argument is in `lib/standing-grants.ts`. -->
        <template v-if="session.hasACommander">
          <dt>Other callers</dt>
          <dd>
            <span class="says" data-cy="info-has-a-commander">{{ ANOTHER_CALLER_IS_ON_IT }}</span>
            <WhatThisIs row="commander" :open="open" @toggle="toggle">
              {{ ANOTHER_CALLER_MAY_REACH_IN }}
            </WhatThisIs>
          </dd>
        </template>

        <template v-if="memory">
          <dt>Process memory</dt>
          <dd data-cy="session-process-memory" title="Agent process memory, excluding commands">
            {{ memory }}
          </dd>
        </template>
        <dt>Provider reference</dt>
        <!-- ⛔ **`data-announced` says which of the two this is, because the TEXT cannot** (163). The
             placeholder is a non-empty string, so `textContent.length > 0` is true from the moment
             this row exists. A test that asks "has the ref been announced" gets an answer that is not a
             sentence it has to parse. -->
        <dd data-cy="session-ref" :data-announced="sessionRef ? 'yes' : 'no'">
          {{ sessionRef ? sessionRef.sessionId : '— (not announced yet)' }}
        </dd>
      </dl>
    </section>

    <!-- ⚑ **Everything here is still on disk tomorrow.** The home is the isolated per-profile one
         and the files are the files IN it — `ProviderConfigInfo`'s own docblock is *"what is
         actually in the provider home"*. ⛔ **`527` §0's table calls *configuration* the
         conversation's, and that is a different configuration**: the one `HO-050` §1.2 sends to the
         rail — model, effort, plan mode, approvals — which is the Controls tab. See
         `what-survives-the-conversation.ts`, where the disagreement is argued rather than silently
         resolved. -->
    <section class="group" data-cy="session-subject-agent" data-subject="agent">
      <h3 class="group-title">{{ SUBJECT_WORDS.agent.title }}</h3>
      <p class="group-says">{{ SUBJECT_WORDS.agent.says }}</p>
      <dl>
        <dt class="wide">Agent home</dt>
        <dd>
          <div class="line">
            <span class="path" data-cy="session-home">{{ config.home }}</span>
            <FolderButton
              v-if="props.onRevealPath"
              :title="'Show the agent home in ' + fileManager"
              :aria-label="'Show the agent home in ' + fileManager"
              class="info-action"
              data-cy="info-reveal-home"
              @click="reveal('home', { of: 'home' })"
            />
          </div>
          <!-- The home IS the memory boundary, so say whose it is right next to it (085).
               ⚠️ **The same three things the launcher names, and the same label for `default`** (167
               §3).
               🔴 **356 · the sentence that used to sit here was FALSE on one provider.** It read
               *"this home, its own CLAUDE.md, and what it remembers across every project"* — and the
               instruction leaf it names is read from the home on one provider and on neither is it
               ever CREATED by this app (357: *"BroBot currently creates neither profile leaf"*). What
               is true of both is the isolation, and that is what the note below now says. The
               environment variable and the profile stay on the row because they are DATA: which
               variable, and whose home. -->
          <!-- Label the home's display identity agent; reserve profile for its slug. The home path above already shows the directory spelling. -->
          <!-- ⚑ **D-017b · a conversation this app ran as nobody says where it came from**, in the
               library's words, and never *agent: BroBot* (154). -->
          <div v-show="open.has('home')" class="muted" data-cy="session-profile">
            {{
              whereItCameFrom(session) ??
              `Agent: ${agentName(session.profileId, props.identities ?? null)}`
            }}
            · {{ config.homeEnv }}
          </div>
          <!-- ⛔ **The same STRING as the launcher's, not the same words typed twice** (384 §1.1).
               `167 §4` requires these two surfaces to describe one boundary identically; until the
               lift that was kept by a source census over two `.vue` files, which is what
               `the-layer-a-file-belongs-to.test.ts` says it exists for. ⚠️ **The trailing clause is this
               surface's own** — the launcher has no variable beside it — so it stays a sibling
               sentence rather than being folded into the shared one. -->
          <WhatThisIs row="home" label="About the agent home" :open="open" @toggle="toggle">
            {{ PROFILE_OWNS }} The variable beside it is what pins that home.
          </WhatThisIs>
          <div v-if="revealRefusal?.row === 'home'" class="absent" data-cy="info-refusal">
            {{ REVEAL_WORDS[revealRefusal.reason] ?? revealRefusal.reason }}
          </div>
        </dd>

        <dt class="wide">Configuration files</dt>
        <dd class="config" data-cy="session-config">
          <DiskFileRow
            v-for="file in config.files"
            :key="file.path"
            :data-cy="`config-file-${file.name}`"
            :data-exists="file.exists"
            :path="file.exists ? file.path : undefined"
            :open-hook="
              file.exists && props.onReadConfigFile ? `info-open-config-${file.name}` : undefined
            "
            :reveal-hook="
              file.exists && props.onRevealPath ? `info-reveal-config-${file.name}` : undefined
            "
            :read-hook="`info-read-config-${file.name}`"
            read-refusal-hook="info-read-refusal"
            :result="reading?.key === file.name ? reading.result : undefined"
            read-note="Current file; may differ from launch."
            no-file-note="this conversation has no such file"
            @open="toggleReading(file.name)"
            @reveal="reveal(`config:${file.name}`, { of: 'config-file', name: file.name })"
          >
            <template v-if="!file.exists" #path-note>
              <span class="absent">{{ file.name }} — not present</span>
            </template>
            <template #before-read>
              <div
                v-if="revealRefusal?.row === `config:${file.name}`"
                class="absent"
                data-cy="info-refusal"
              >
                {{ REVEAL_WORDS[revealRefusal.reason] ?? revealRefusal.reason }}
              </div>
            </template>
          </DiskFileRow>
          <!-- ⚑ **Each file's sentence stays WITH its name inside the fold** (356 §1). The prose is
               moved, not deleted, and a note detached from the file it explains would be the same
               merged blob 086 rules against — so the fold repeats the name rather than the path. -->
          <WhatThisIs row="config" label="About configuration files" :open="open" @toggle="toggle">
            <div>{{ config.model }}</div>
            <div v-for="file in config.files" :key="file.path" class="note-file">
              <span class="mono">{{ file.name }}</span> — {{ file.note }}
            </div>
            <div v-if="config.authNote">{{ config.authNote }}</div>
          </WhatThisIs>
          <button
            class="icon-button refresh"
            title="Read configuration files again"
            aria-label="Read configuration files again"
            data-cy="refresh-config"
            @click="emit('refreshConfig')"
          >
            <svg class="icon"><use href="#i-refresh" /></svg>
          </button>
        </dd>

        <!-- 🔴 **739 · `736` F-1 — what *Always allow* kept in this conversation**, in the agent's
             group: it outlives the conversation, so it is not drawn among what ends with it. The
             fold names each file, verbatim (`740` moves a Claude rule's, R99). -->
        <template v-if="kept.length > 0">
          <dt>{{ KEPT_BEYOND_THIS_CONVERSATION }}</dt>
          <dd>
            <span class="granted" data-cy="info-kept">{{
              kept.map((one) => one.said).join(' · ')
            }}</span>
            <WhatThisIs row="kept" :open="open" @toggle="toggle">
              <div>{{ KEPT_BEYOND_IT_SAYS }}</div>
              <div v-for="one in kept" :key="keptAndWhere(one)" class="note-file">
                {{ keptAndWhere(one) }}
              </div>
            </WhatThisIs>
          </dd>
        </template>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.session-info {
  padding: 0 var(--space-9) var(--space-7);
  color: var(--text-soft);
  font-family: var(--font-sans);
  font-size: var(--type-body);
}

.group {
  padding-top: var(--space-10);
}

.group + .group {
  border-top: var(--border-width) solid var(--line);
}

.group-title {
  margin: 0;
  color: var(--text);
  font-size: var(--type-reading);
  font-weight: var(--fw-section);
}

.group-says {
  margin: var(--space-4) 0 var(--space-7);
  color: var(--muted);
  font-size: var(--type-small);
}

dl {
  display: grid;
  margin: 0;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  overflow-wrap: anywhere;
}

dt,
dd {
  margin: 0;
  padding-block: var(--space-7);
  border-top: var(--border-width) solid var(--line);
}

dt {
  font-weight: var(--fw-medium);
}

dd {
  color: var(--text);
  text-align: end;
}

dt:first-child,
dt:first-child + dd {
  border: 0;
}

.wide,
.wide + dd {
  grid-column: 1 / -1;
  text-align: start;
}

.wide {
  padding-bottom: var(--space-2);
}

.wide + dd {
  padding-top: 0;
  border: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.wide + dd > :deep(.note),
.wide + dd > .muted,
.wide + dd > .absent {
  flex-basis: 100%;
  order: 1;
}

.line {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: var(--space-4);
}

.path {
  min-width: 0;
  flex: 1;
  cursor: text;
  overflow-wrap: anywhere;
  user-select: all;
}

/* ⚑ **529 · the amber is INK, not a card.** On the Controls tab these four names sat in a
   bordered `--waiting-bg` box; in an index of rows a card would be the loudest thing on a surface
   whose job is to be scanned. ⛔ The colour is kept because it is the app's own register for *this
   session stopped asking*, and it is the one fact on this panel that is a standing risk. */
.granted {
  color: var(--waiting-text-label);
  overflow-wrap: anywhere;
}

/* ⚠️ **A sentence, so it takes the prose size and the sans face** — the same pair `.note` takes.
   ⛔ It sits in the value column beside mono paths, and that is the honest drawing: it is a
   different KIND of fact and the column is not a promise that everything in it is a path. */
.says {
  color: var(--text-soft);
  font-family: var(--font-sans);
  font-size: var(--type-small);
  line-height: 1.5;
}

/* A file that is not there reads as not there, never as a bare path. */
.absent {
  color: var(--muted);
  font-style: italic;
}

.config {
  --disk-file-refusal-ink: var(--muted);
}

.muted {
  font-size: var(--type-caption);
  color: var(--muted);
}

.mono {
  font-family: var(--font-mono);
}

.note-file {
  margin-top: var(--space-2);
}

.line :deep(.info-action),
.refresh {
  display: inline-grid;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  place-items: center;
}

.line :deep(.info-action .icon),
.wide + dd :deep(.why.compact .icon),
.refresh .icon {
  width: var(--type-body);
  height: var(--type-body);
}

.line :deep(.info-action:hover),
.refresh:hover {
  background: var(--wash-2);
  color: var(--text);
}

.wide + .config {
  display: grid;
  margin-top: -26px;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto auto;
}

.config > :deep(:not(.why, .refresh)) {
  grid-column: 1 / -1;
}

.config > :deep(.why) {
  grid-area: 1 / 3;
}

.refresh {
  grid-area: 1 / 2;
}

.wide:has(+ .config) {
  padding: var(--space-7) 60px 0 0;
  line-height: 26px;
}

.index-entry {
  display: flex;
  width: 100%;
  align-items: center;
  padding: var(--space-9) 0;
  border: 0;
  border-bottom: var(--border-width) solid var(--line);
  border-radius: 0;
  background: transparent;
  color: var(--accent-text);
  font-size: var(--type-body);
  font-weight: var(--fw-medium);
  gap: var(--space-5);
  text-align: left;
}

.index-entry:hover {
  text-decoration: underline;
}

.index-entry .go {
  margin-left: auto;
}
</style>

<style scoped src="../styles/disk-file-action.css"></style>
