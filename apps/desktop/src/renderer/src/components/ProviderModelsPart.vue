<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CapabilityStatus, Provider } from '../../../shared/runtime-ipc'
import { theListedRow } from '../../../shared/model-choice'
import { modelListSays } from '../lib/provider-card-says'
import { inTheListsSpelling, theFormStartsOn, type ModelLists } from '../lib/model-lists'
import LoadingCards from './LoadingCards.vue'
import ProviderPartHead from './ProviderPartHead.vue'

/** A provider card's Models part: what new conversations start on, the list, and a person's own. */
const props = defineProps<{
  open: boolean
  bodyId: string
  provider: Provider
  name: string
  lists: ModelLists
  signIn: CapabilityStatus
  reprovision: CapabilityStatus
  /** The card is reading the list again after a new connection. */
  modelsRefreshing: boolean
}>()

const emit = defineEmits<{
  toggle: []
  /** The answer to a person's add or remove, which a folded part opens for. */
  said: [text: string | null]
}>()

const held = computed(() => props.lists.held(props.provider))
const list = computed(() => (held.value?.state === 'answered' ? held.value.list : null))

const listSays = computed(() =>
  modelListSays({
    held: held.value,
    refreshing: props.modelsRefreshing,
    name: props.name,
    signIn: props.signIn,
    reprovision: props.reprovision,
  }),
)

const startsOn = computed(() => {
  const pair = theFormStartsOn(props.lists.choices(props.provider))
  if (pair === null) return `${props.name}’s own default`
  const model = inTheListsSpelling(list.value, pair.model)
  return pair.effort === null ? model : `${model} · ${pair.effort}`
})
/** Read-only: change the last-picked pair on the new-conversation form, not app-wide. */
const startsOnWhy = computed(() =>
  list.value?.lastPicked != null
    ? 'the last one you picked. Pick another on the new-conversation form to change it.'
    : 'until you pick another on the new-conversation form.',
)

const adding = ref(false)
const addName = ref('')
const modelBusy = ref(false)
const modelSaid = ref<string | null>(null)
watch(modelSaid, (text) => emit('said', text))

async function addModel(): Promise<void> {
  const id = addName.value.trim()
  if (id === '' || modelBusy.value) return
  // A new operation's answer is news even when its words repeat the last one's.
  modelSaid.value = null
  if (list.value !== null && theListedRow(list.value.models, id) !== undefined) {
    modelSaid.value = `“${id}” is already in ${props.name}’s list.`
    return
  }
  modelBusy.value = true
  modelSaid.value = await props.lists.add(props.provider, id).finally(() => {
    modelBusy.value = false
  })
  if (modelSaid.value === null) {
    adding.value = false
    addName.value = ''
  }
}

async function removeModel(id: string): Promise<void> {
  if (modelBusy.value) return
  modelSaid.value = null
  modelBusy.value = true
  modelSaid.value = await props.lists.remove(props.provider, id).finally(() => {
    modelBusy.value = false
  })
}

function readModelsAgain(): void {
  void props.lists.read(props.provider)
}
</script>

<template>
  <section class="part" data-cy="provider-models" :data-open="open">
    <ProviderPartHead
      icon="#i-list"
      title="Models"
      :open="open"
      :controls="bodyId"
      @toggle="emit('toggle')"
    />
    <div v-show="open" :id="bodyId" class="part-body">
      <p v-if="list" class="line starts-on" data-cy="provider-starts-on">
        <svg class="icon" aria-hidden="true"><use href="#i-spark" /></svg>
        New conversations start on <strong>{{ startsOn }}</strong>
        <span class="quiet"> — {{ startsOnWhy }}</span>
      </p>
      <LoadingCards v-if="held === null || held.state === 'asking'" :count="2" />
      <p
        v-else-if="listSays?.message"
        class="line"
        :class="{ warn: listSays.tone === 'warn' }"
        data-cy="provider-models-said"
        :title="'detail' in listSays ? listSays.detail : undefined"
      >
        {{ listSays.message }}
        <strong v-if="listSays.remedy">{{ listSays.remedy }}</strong>
        <button
          v-if="!modelsRefreshing && (held?.state === 'unread' || list?.notAsked)"
          type="button"
          class="link"
          @click="readModelsAgain"
        >
          Try again
        </button>
      </p>
      <ul v-if="list && list.models.length > 0" class="models" data-cy="provider-model-rows">
        <li
          v-for="row in list.models"
          :key="row.id"
          class="model"
          data-cy="provider-model-row"
          :data-model="row.id"
          :title="row.description ?? row.id"
        >
          <span class="model-name">{{ row.label }}</span>
          <span v-if="row.resolvesTo" class="tag">→ {{ row.resolvesTo }}</span>
          <span v-if="row.isDefault" class="tag">default</span>
          <span v-if="row.addedBy === 'a-person'" class="tag">added by you</span>
          <button
            v-if="row.addedBy === 'a-person'"
            class="delete"
            type="button"
            data-cy="provider-model-delete"
            :aria-label="`Delete ${row.id} from your ${name} models`"
            :disabled="modelBusy"
            @click="removeModel(row.id)"
          >
            <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
          </button>
        </li>
      </ul>
      <form v-if="adding" class="key-form" @submit.prevent="addModel">
        <input
          v-model="addName"
          type="text"
          spellcheck="false"
          data-cy="provider-model-add-name"
          :placeholder="`its id, exactly as ${name} names it`"
        />
        <button type="submit" :disabled="modelBusy || addName.trim() === ''">Add</button>
        <button type="button" @click="adding = false">Cancel</button>
      </form>
      <button
        v-else
        type="button"
        class="link"
        data-cy="provider-model-add-open"
        @click="adding = true"
      >
        + Add a {{ name }} model…
      </button>
      <p v-if="modelSaid" class="line warn" role="status">{{ modelSaid }}</p>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
