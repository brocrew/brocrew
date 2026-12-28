<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import type { AssistantActs } from '../composables/useAssistantActs'
import { useAssistantAnswers } from '../composables/useAssistantAnswers'
import { useDraggedPlace } from '../composables/useDraggedPlace'
import { chordHeld, chordSaid, platformHere } from '../lib/this-computer'
import type { WaitingLine } from '../lib/waiting-lines'
import { leaveEverySheet } from './OverlayHost.vue'
import PromptComposer from './PromptComposer.vue'

/**
 * A small window over every page. It lists what waits for the person and opens it, stops an agent,
 * passes words on and answers a question that takes only words. It never approves or chooses. What
 * it said and what is typed live only in here.
 */
const props = defineProps<{
  /** Everything that waits now, the longest waiting first. */
  waiting: readonly WaitingLine[]
  /** Why the list may be short now, or null when it was read whole. */
  short: string | null
  /** Opens what a line leads to; false where it didn't open. */
  open: (line: WaitingLine) => Promise<boolean>
  acts: AssistantActs
}>()

const isOpen = ref(false)
const draft = ref('')
const root = ref<HTMLElement | null>(null)
const pill = ref<HTMLButtonElement | null>(null)
const box = ref<InstanceType<typeof PromptComposer> | null>(null)
const underTheTitleBar = (): number =>
  parseFloat(getComputedStyle(root.value!).getPropertyValue('--titlebar-h')) || 0
const { place, grip, endsADrag } = useDraggedPlace(root, 'brobot2.assistantPlace', underTheTitleBar)

/** Whether any of what stands in the box was spoken, however much was typed since. */
const isDictated = ref(false)
watch(draft, (text) => text === '' && (isDictated.value = false), { flush: 'sync' })
const { list, said, ask, pick, showListAgain } = useAssistantAnswers(draft, isDictated, {
  waiting: () => props.waiting,
  short: () => props.short,
  open: (line) => props.open(line),
  clearTheWay,
  acts: props.acts,
})

/** Closes a sheet in front, and has the caret in here before anything opens. */
async function clearTheWay(): Promise<boolean> {
  if (!(await leaveEverySheet())) return false
  box.value?.focus()
  return true
}

/**
 * The page it opened may have moved the keyboard; what is typed next belongs in here. Whoever has
 * gone on to a field there meanwhile is left in it.
 */
async function keepTheCaret(doing: Promise<void>): Promise<void> {
  await doing
  await nextTick()
  const on = document.activeElement
  if (!on?.matches('input, textarea') || root.value?.contains(on)) box.value?.focus()
}

/** The words the Mac heard last, while they go. */
let justSpoken = ''

/** What is spoken goes by itself; what is typed waits for Send. */
async function carryOutWhatWasSaid(words: string): Promise<void> {
  isDictated.value = true
  justSpoken = words
  await nextTick()
  await box.value?.send()
  justSpoken = ''
}

let cameFrom: HTMLElement | null = null

async function openUp(): Promise<void> {
  if (!isOpen.value) cameFrom = document.activeElement as HTMLElement | null
  isOpen.value = true
  await nextTick()
  box.value?.focus()
}

async function makeSmall(): Promise<void> {
  isOpen.value = false
  await nextTick()
  if (cameFrom?.isConnected && cameFrom !== document.body && cameFrom.checkVisibility())
    cameFrom.focus()
  else pill.value?.focus()
}

function onKey(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== 'j' || event.shiftKey || event.altKey) return
  if (!chordHeld(event, platformHere())) return
  event.preventDefault()
  void openUp()
}

/** The room the page leaves at its end, while this stands over it. */
const height = ref(0)

/**
 * While the pointer is on it, it doesn't leave the pointer, whatever comes on the page and however
 * short its next answer is: a press meant for it never lands on what is under it.
 */
const underThePointer = ref<{ bottom: number; reach: number } | null>(null)
function hold({ clientY }: PointerEvent): void {
  const { bottom } = root.value!.getBoundingClientRect()
  underThePointer.value = { bottom: window.innerHeight - bottom, reach: bottom - clientY + 4 }
}
const style = computed(() => {
  const held = underThePointer.value
  // Put somewhere by hand, it would get shorter at both ends.
  const tall = place.value ? height.value : (held?.reach ?? 0)
  return {
    ...place.value,
    ...(held && isOpen.value && { minHeight: `${tall}px` }),
  }
})

let measured: ResizeObserver | null = null
const ROOM = '--assistant-room'
const HELD_AT = '--notices-held-at'
onMounted(() => {
  window.addEventListener('keydown', onKey)
  measured = new ResizeObserver(() => (height.value = root.value?.offsetHeight ?? 0))
  measured.observe(root.value!)
  const page = document.documentElement.style
  watchEffect(() => page.setProperty(ROOM, `${place.value ? 0 : height.value}px`))
  // The whole column is held, so that a notice still stacks above it.
  watchEffect(() => {
    const held = place.value ? null : underThePointer.value
    if (held) page.setProperty(HELD_AT, `calc(${held.bottom}px - var(--space-9))`)
    else page.removeProperty(HELD_AT)
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  measured?.disconnect()
  for (const one of [ROOM, HELD_AT]) document.documentElement.style.removeProperty(one)
})

/**
 * What may be said into it: whom the person may name, those of the newest conversations first, and
 * then how a request begins with each. The recogniser finds a name far better with the word before
 * it, and writes only its own language's letters, so the names go without accents.
 */
const words = computed(() => {
  const names = [
    ...new Set(
      (props.acts.reachable.value ?? []).map(({ name }) =>
        name.normalize('NFD').replace(/\p{M}/gu, ''),
      ),
    ),
  ]
  return [...names, ...names.map((name) => `Stop ${name}`), ...names.map((name) => `Tell ${name}`)]
})
const chord = chordSaid(platformHere(), 'J')
</script>

<template>
  <!-- Its drags leave the caret where it is. -->
  <section
    ref="root"
    class="assistant"
    :class="{ open: isOpen, 'by-hand': place }"
    :style="style"
    aria-label="Assistant"
    data-cy="assistant"
    data-chat-theme="light"
    @pointerenter="hold"
    @pointermove="hold"
    @pointerleave="underThePointer = null"
  >
    <button
      v-if="!isOpen"
      ref="pill"
      type="button"
      class="pill"
      :title="`Open (${chord})`"
      data-cy="assistant-pill"
      v-bind="grip"
      @mousedown.prevent
      @click="endsADrag($event) || openUp()"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-spark" /></svg>
      Assistant
    </button>
    <div v-else class="window" @keydown.esc.stop.prevent="makeSmall">
      <div class="top" data-cy="assistant-top" v-bind="grip" @mousedown.prevent>
        <p class="said" role="status" data-cy="assistant-said">
          <template v-if="said">
            {{ said.words }}
            <button
              v-if="said.listAgain"
              type="button"
              class="bb-link"
              data-cy="assistant-list-again"
              @click="showListAgain"
            >
              Show the list
            </button>
          </template>
          <strong v-else-if="list">{{ list.head }}</strong>
        </p>
        <button
          type="button"
          class="small"
          aria-label="Make small"
          title="Make small (Esc)"
          data-cy="assistant-small"
          @click="makeSmall"
        >
          –
        </button>
      </div>
      <ol v-if="list && !said" class="lines" data-cy="assistant-lines">
        <li v-for="line in list.lines" :key="line.key">
          <span class="line"
            ><button
              type="button"
              class="name"
              @mousedown.prevent
              @click="keepTheCaret(pick(line))"
            >
              {{ line.name }}</button
            >{{ line.rest }}</span
          >
        </li>
      </ol>
      <p v-if="list?.more && !said" class="more">{{ list.more }}</p>
      <PromptComposer
        ref="box"
        v-model:draft="draft"
        state="idle"
        placeholder="Ask the assistant…"
        aside
        :expected-words="words"
        @dictated="carryOutWhatWasSaid"
        :submit="(text) => keepTheCaret(ask(text, justSpoken))"
      />
    </div>
  </section>
</template>

<style scoped>
.assistant {
  display: flex;
  flex: none;
  align-self: flex-end;
  max-width: 100%;
  pointer-events: auto;
}

.assistant.open {
  width: 300px;
}

/* A share of the room left, across and down: whole in the window, whatever its size. */
.assistant.by-hand {
  position: fixed;
  top: calc(var(--titlebar-h) + var(--down) * (100vh - var(--titlebar-h)));
  left: calc(var(--across) * 100vw);
  max-width: 100vw;
  max-height: calc(100vh - var(--titlebar-h));
  translate: round(calc(var(--across) * -100%), 1px) round(calc(var(--down) * -100%), 1px);
}

.pill,
.window {
  border: var(--border-width) solid var(--accent-border);
  background: var(--panel);
  /* Small enough for the room its column leaves around it, which cuts off the rest. */
  box-shadow: var(--shadow-float);
  color: var(--text);
}

.pill {
  display: inline-flex;
  height: var(--space-24);
  align-items: center;
  padding: 0 var(--space-9);
  border-radius: var(--radius-pill);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  gap: var(--space-4);
  touch-action: none;
}

.pill .icon {
  width: 16px;
  height: 16px;
  color: var(--accent-text);
}

.window {
  display: flex;
  width: 100%;
  min-height: 0;
  flex-direction: column;
  padding: var(--space-4);
  border-radius: var(--radius-card);
  gap: var(--space-4);
  overflow-y: auto;
}

/* The box stays at the lower end where the words above it got fewer. */
.window > .composer-wrap {
  margin-top: auto;
}

.top {
  display: flex;
  align-items: flex-start;
  padding-left: var(--space-4);
  cursor: grab;
  gap: var(--space-4);
  touch-action: none;
  user-select: none;
}

.top:active {
  cursor: grabbing;
}

.said {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}

.small {
  width: var(--space-12);
  height: var(--space-10);
  flex: none;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text-soft);
  line-height: 1;
}

.small:hover {
  background: var(--wash-3);
}

.lines {
  margin: 0;
  padding: 0 var(--space-4) 0 var(--space-12);
  font-size: var(--type-small);
}

.lines li + li {
  margin-top: var(--space-3);
}

.lines li::marker {
  color: var(--muted);
}

.line {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}

.name {
  display: inline;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
  text-decoration: underline;
}

.more {
  margin: 0;
  padding-left: var(--space-4);
  color: var(--muted);
  font-size: var(--type-caption);
}
</style>
