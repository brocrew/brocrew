<script setup lang="ts">
import { computed, ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import { useAgeClock } from '../composables/useAgeClock'
import { TASK_TREE_TOP, useTaskTree } from '../composables/useTaskTree'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { agentName, type AgentIdentity } from '../../../shared/runtime-ipc'
import CardEmpty from './CardEmpty.vue'
import TaskBranch from './TaskBranch.vue'
import WorkSearch from './WorkSearch.vue'

/**
 * The whole tree of work a conversation has given out, one level for each arrow that is opened. It
 * starts at the tasks the conversation holds; work given straight under the conversation itself
 * stands under a heading with its own name.
 */
const props = defineProps<{
  conversation: string
  /** The conversation's own title, as its header says it. */
  title: string | null
  /** The agent of this conversation, by its profile. */
  profile: string | null
  identities: readonly AgentIdentity[] | null
  active: boolean
  /** Moves when work may have changed. */
  revision: number
}>()

const sessions = useClientApi().sessions
const cast = useWhoCalledWhom()
const now = useAgeClock()
const tree = useTaskTree({
  read: (asked) => sessions.workUnder(asked),
  of: () => props.conversation,
  shown: () => props.active,
  revision: () => props.revision,
})
const top = computed(() => tree.levels.value.get(TASK_TREE_TOP))
const root = computed(() => top.value?.root ?? null)
const nothing = computed(() => {
  const level = top.value
  if (!level || level.failed || level.root !== null) return false
  return level.counts.open + level.counts.ended + level.counts.unread === 0
})
/** The root by its label and the conversation's title, or the label alone where that is all. */
const heading = computed(() => {
  const label = root.value?.label ?? ''
  const title = props.title ?? root.value?.title
  return title && title !== label ? `${label} · ${title}` : label
})
const says = computed(() => cast.railSays.value?.get(props.conversation)?.word ?? null)

/** Up and Down go from one press to the next; Right opens a branch, Left folds it or goes up one. */
const page = ref<HTMLElement | null>(null)
function moved(event: KeyboardEvent): void {
  const here = event.target
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!(here instanceof HTMLElement) || page.value === null) return
  const stops = [...page.value.querySelectorAll<HTMLElement>('[data-tree-stop], .heading')].filter(
    (stop) => stop instanceof HTMLButtonElement,
  )
  const at = stops.findIndex((stop) => stop === here)
  if (at === -1) return
  const expanded = here.getAttribute('aria-expanded')
  const to =
    event.key === 'ArrowDown'
      ? stops[at + 1]
      : event.key === 'ArrowUp'
        ? stops[at - 1]
        : event.key === 'Home'
          ? stops[0]
          : event.key === 'End'
            ? stops.at(-1)
            : undefined
  if (to) to.focus()
  else if (event.key === 'ArrowRight' && expanded === 'false') here.click()
  else if (event.key === 'ArrowLeft' && expanded === 'true') here.click()
  else if (event.key === 'ArrowLeft')
    here
      .closest('ol')
      ?.parentElement?.querySelector<HTMLElement>(':scope > [data-tree-stop]')
      ?.focus()
  else return
  event.preventDefault()
}
</script>

<template>
  <div ref="page" class="task-tree" data-cy="task-tree" @keydown="moved">
    <div class="column">
      <WorkSearch :conversation="props.conversation" />
      <section v-if="root" :aria-label="root.label">
        <header class="own">
          <button
            type="button"
            class="own-arrow"
            data-cy="task-tree-root"
            data-tree-stop
            :aria-expanded="tree.isOpen(root.piece)"
            :aria-label="`Tasks given out for ${root.label}`"
            @click="tree.toggle(root.piece)"
          >
            <svg
              class="icon bb-chevron"
              :class="{ open: tree.isOpen(root.piece) }"
              aria-hidden="true"
            >
              <use href="#i-chevron" />
            </svg>
          </button>
          <h3 :title="heading">{{ heading }}</h3>
          <span class="who">{{ agentName(props.profile, props.identities) }}</span>
          <span v-if="says" class="says" :title="says" data-cy="task-tree-says">{{ says }}</span>
        </header>
        <TaskBranch
          v-if="tree.isOpen(root.piece)"
          class="under"
          :tree="tree"
          :of="root.piece"
          :under="root.label"
          :depth="1"
          :conversation="props.conversation"
          :identities="props.identities"
          :now="now"
          :can-open="cast.goTo.value !== null"
          @open="cast.goTo.value?.($event)"
        />
      </section>
      <CardEmpty
        v-if="nothing"
        icon="#i-list"
        says="No tasks yet"
        hint="Work this agent gets or gives out shows here."
        data-cy="task-tree-empty"
      />
      <TaskBranch
        v-else
        :tree="tree"
        :of="TASK_TREE_TOP"
        under=""
        :depth="1"
        :conversation="props.conversation"
        :identities="props.identities"
        :now="now"
        :can-open="cast.goTo.value !== null"
        @open="cast.goTo.value?.($event)"
      />
    </div>
  </div>
</template>

<style scoped>
.task-tree {
  --task-arrow: 24px;
  /* From a row's left edge to the line and arrows of what is under it. */
  --line-at: 14px;
  --task-step: 34px;
  container: task-tree / inline-size;
  min-width: 0;
  min-height: 0;
  flex: 1;
  overflow: auto;
}
.column {
  display: flex;
  max-width: 860px;
  flex-direction: column;
  margin: 0 auto;
  padding: var(--space-6);
  gap: var(--space-8);
}
@container task-tree (max-width: 640px) {
  .column {
    --task-step: 28px;
    padding-inline: 0;
  }
}
.own {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: var(--space-5);
}
/* The state gives way first, then the title. */
.own h3,
.says {
  overflow: hidden;
  min-width: 0;
  margin: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.own h3 {
  flex: 0 1 auto;
  margin-inline-start: calc(-1 * var(--space-5));
  font-size: var(--type-body);
}
.who,
.says {
  color: var(--text-soft);
  font-size: var(--type-small);
}
.who {
  flex: none;
  margin-inline-start: auto;
}
.says {
  flex: 0 1000 auto;
}
.under {
  margin-top: var(--space-5);
}
.own-arrow {
  display: inline-grid;
  width: var(--task-arrow);
  height: var(--task-arrow);
  flex: none;
  align-self: center;
  margin-inline: calc(var(--line-at) - var(--task-arrow) / 2)
    calc(var(--task-step) - var(--line-at) - var(--task-arrow) / 2);
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  cursor: pointer;
  place-items: center;
}
.own-arrow .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
}
.own-arrow:hover {
  color: var(--accent-text);
}
</style>
