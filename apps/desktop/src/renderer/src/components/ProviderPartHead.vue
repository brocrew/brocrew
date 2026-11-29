<script setup lang="ts">
/** A provider card part's heading: its icon and name, and the press that folds or opens it. */
defineProps<{
  icon: string
  title: string
  open: boolean
  /** The id of the part's body, which the press shows or hides. */
  controls: string
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <h3>
    <button
      type="button"
      class="fold"
      :aria-expanded="open"
      :aria-controls="controls"
      @click="emit('toggle')"
    >
      <svg class="icon section-icon" aria-hidden="true"><use :href="icon" /></svg>{{ title
      }}<svg class="icon chevron" :class="{ folded: !open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
    </button>
  </h3>
</template>

<style scoped src="./fold-heading-presentation.css"></style>
<style scoped src="./ProviderCard.css"></style>
