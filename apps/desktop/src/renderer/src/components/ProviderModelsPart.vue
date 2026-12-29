<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { Provider } from '../../../shared/runtime-ipc'
import { lastPickWords, modelListSays } from '../lib/provider-card-says'
import { withArticle, type ModelLists } from '../lib/model-lists'
import DeleteModelButton from './DeleteModelButton.vue'
import ErrorDetails from './ErrorDetails.vue'
import LoadingCards from './LoadingCards.vue'

/** Lists what the connection offers and shows its last pick. */
const props = defineProps<{
  provider: Provider
  /** The connection whose models these are; the provider's default when not named. */
  connectionId?: string
  /** That connection reads Ready. */
  ready?: boolean
  name: string
  lists: ModelLists
  /** The card is reading the list again after a new connection. */
  modelsRefreshing: boolean
  /** The list alone, on the page: adding and removing are in the drawer. */
  brief?: boolean
}>()

/** The answer to a person's add or remove. */
const modelSaid = ref<string | null>(null)

const held = computed(() => props.lists.held(props.provider, undefined, props.connectionId))
onMounted(() => {
  if (props.connectionId !== undefined)
    void props.lists.read(props.provider, undefined, {
      once: true,
      connectionId: props.connectionId,
    })
})
const list = computed(() => (held.value?.state === 'answered' ? held.value.list : null))
const triesAgain = ref(false)
const readsAgain = computed(() => props.modelsRefreshing || triesAgain.value)
/** Whether the list is being read again: the words say so, and no Try again is offered then. */
const updating = computed(
  () => held.value?.state === 'answered' && (readsAgain.value || !!held.value.refreshing),
)
/** What this connection's own list says over its rows. */
const listSays = computed(() =>
  modelListSays({
    held: held.value,
    refreshing: readsAgain.value,
    name: props.name,
    ready: props.ready,
  }),
)
/** A list waiting on its connection's setup has nothing to try again. */
const waitsOnSetup = computed(
  () => listSays.value !== null && 'retry' in listSays.value && listSays.value.retry === false,
)

const lastPick = computed(() => (list.value === null ? null : lastPickWords(list.value)))

const adding = ref(false)
const addName = ref('')
const modelBusy = ref(false)

async function addModel(): Promise<void> {
  const id = addName.value.trim()
  if (id === '' || modelBusy.value) return
  // A new operation's answer is news even when its words repeat the last one's.
  modelSaid.value = null
  modelBusy.value = true
  const said = await props.lists.add(props.provider, id).finally(() => {
    modelBusy.value = false
  })
  modelSaid.value = said
  if (said === null) {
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

async function readModelsAgain(): Promise<void> {
  triesAgain.value = true
  await props.lists
    .read(props.provider, undefined, { connectionId: props.connectionId })
    .finally(() => (triesAgain.value = false))
}
</script>

<template>
  <section class="models-part" data-cy="provider-models">
    <h3 class="models-heading">Models and efforts</h3>
    <LoadingCards v-if="held === null || held.state === 'asking'" :count="1" />
    <p
      v-else-if="listSays?.message"
      class="line"
      :class="{ warn: listSays.tone === 'warn' }"
      data-cy="provider-models-said"
    >
      {{ listSays.message }}
      <button
        v-if="!updating && !waitsOnSetup && (held?.state === 'unread' || list?.notAsked)"
        type="button"
        class="link"
        @click="readModelsAgain"
      >
        Try again
      </button>
    </p>
    <ErrorDetails
      v-if="listSays && 'detail' in listSays && listSays.detail"
      :detail="listSays.detail"
    />
    <p v-if="brief && lastPick" class="line quiet" data-cy="provider-starts-on">
      {{ lastPick }}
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
        <span class="model-name">
          {{ row.label }}
          <span v-if="row.resolvesTo" class="tag">→ {{ row.resolvesTo }}</span>
          <span v-if="row.addedBy === 'a-person'" class="tag">added by you</span>
        </span>
        <span v-if="row.efforts?.length" class="tag model-efforts">{{
          row.efforts.map((effort) => effort.label).join(' · ')
        }}</span>
        <DeleteModelButton
          v-if="row.addedBy === 'a-person' && !brief"
          :model="row.id"
          :provider-name="name"
          data-cy="provider-model-delete"
          :disabled="modelBusy"
          @click="removeModel(row.id)"
        />
      </li>
    </ul>
    <p v-if="!brief && lastPick" class="line quiet" data-cy="provider-starts-on">
      {{ lastPick }}
    </p>
    <form v-if="adding && !brief" class="key-form" @submit.prevent="addModel">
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
      v-else-if="!brief"
      type="button"
      class="link"
      data-cy="provider-model-add-open"
      @click="adding = true"
    >
      + Add {{ withArticle(name) }} model…
    </button>
    <p v-if="modelSaid" class="line warn" role="status">{{ modelSaid }}</p>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
