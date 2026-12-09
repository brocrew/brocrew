<script setup lang="ts">
import { useClientApi } from '../client-provider/injection'
import { readableError } from '../lib/session-record'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ProfileSkillMetadata } from '../../../shared/skills-window'
import LoadingCards from './LoadingCards.vue'
import SheetEntry from './SheetEntry.vue'
import SheetTab from './SheetTab.vue'

const props = defineProps<{ profileSlug: string; active: boolean }>()
const client = useClientApi()
const emit = defineEmits<{ settings: ['skills'] }>()
const items = ref<readonly ProfileSkillMetadata[]>([])
const loaded = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const nextOffset = ref<number | null>(null)
const opened = ref<string | null>(null)
const keyOf = (skill: ProfileSkillMetadata) =>
  `${skill.builtIn ? 'built-in' : 'shared'}/${skill.folder}`
const used = (skill: ProfileSkillMetadata) => skill.enabled && (!skill.builtIn || skill.given)
const groups = computed(() => [
  { heading: '', skills: items.value.filter(used) },
  { heading: 'Not used by this agent', skills: items.value.filter((skill) => !used(skill)) },
])
let epoch = 0
let sequence = 0

async function read(offset = 0): Promise<void> {
  if (!props.active || loading.value) return
  const profile = props.profileSlug
  const generation = epoch
  const request = ++sequence
  loading.value = true
  error.value = null
  try {
    const runtime = client.sessions
    const skills = runtime?.skills
    if (skills === undefined) throw new Error('Skills could not be read.')
    const reply = await skills.call(runtime, {
      operation: 'profile-list',
      profileId: profile,
      ...(offset === 0 ? {} : { offset }),
    })
    if (generation !== epoch || request !== sequence || !props.active) return
    if (reply.operation !== 'profile-list') throw new Error('Skills could not be read.')
    items.value = offset === 0 ? reply.skills : [...items.value, ...reply.skills]
    nextOffset.value = reply.nextOffset ?? null
    loaded.value = true
  } catch (cause) {
    if (generation === epoch && request === sequence && props.active)
      error.value = readableError(cause)
  } finally {
    if (generation === epoch && request === sequence) loading.value = false
  }
}

watch(
  () => props.profileSlug,
  () => {
    epoch++
    sequence++
    items.value = []
    loaded.value = false
    loading.value = false
    error.value = null
    nextOffset.value = null
    if (props.active) void read()
  },
  { immediate: true },
)
watch(
  () => props.active,
  (active) => {
    if (active) void read()
    else {
      sequence++
      loading.value = false
    }
  },
)
onBeforeUnmount(() => {
  epoch++
  sequence++
})
</script>

<template>
  <SheetTab class="profile-skills" data-cy="agent-skills">
    <LoadingCards v-if="loading && !loaded" :count="2" />
    <div v-if="error" class="notice">
      <p role="alert" data-cy="agent-skills-error">Couldn't load skills.</p>
      <button type="button" @click="read()">Try again</button>
    </div>
    <p v-if="loaded && !loading && !error && items.length === 0" data-cy="agent-skills-empty">
      No skills found.
    </p>
    <template v-for="group in groups" :key="group.heading">
      <template v-if="group.skills.length > 0">
        <h3 v-if="group.heading">{{ group.heading }}</h3>
        <ul class="rows">
          <SheetEntry
            v-for="skill in group.skills"
            :key="keyOf(skill)"
            :title="skill.name"
            :meta="skill.builtIn ? 'Built-in' : 'Shared'"
            :badge="skill.builtIn && !skill.given ? 'Not given' : skill.enabled ? '' : 'Off'"
            :line="skill.description"
            :open="opened === keyOf(skill)"
            data-cy="agent-skill"
            @toggle="opened = opened === keyOf(skill) ? null : keyOf(skill)"
          >
            <p>{{ skill.description }}</p>
          </SheetEntry>
        </ul>
      </template>
    </template>
    <button v-if="nextOffset !== null" type="button" :disabled="loading" @click="read(nextOffset)">
      Show more
    </button>
    <template #actions>
      <button type="button" data-cy="agent-skills-settings" @click="emit('settings', 'skills')">
        Change in Settings → Skills
      </button>
    </template>
  </SheetTab>
</template>
