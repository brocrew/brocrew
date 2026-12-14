<script setup lang="ts">
import { ref } from 'vue'
import { copyText } from '../lib/copy-text'

/** The one Copy link button: copies the link and says so beside it in the place's own words. */
const props = defineProps<{ link: string; copied?: string; refused: string }>()
defineOptions({ inheritAttrs: false })

const said = ref<string | null>(null)
async function copy(): Promise<void> {
  said.value = (await copyText(props.link)) ? (props.copied ?? null) : props.refused
}
</script>

<template>
  <button type="button" v-bind="$attrs" @click="copy">Copy link</button>
  <span v-if="said" role="status">{{ said }}</span>
</template>
