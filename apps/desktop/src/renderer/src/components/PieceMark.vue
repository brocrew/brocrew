<script setup lang="ts">
import type { CastWork } from '../lib/working-together'

defineProps<{ piece: Pick<CastWork, 'open' | 'reading'> | null }>()
</script>

<template>
  <span role="img" :aria-label="piece?.reading.word" :title="piece?.reading.word">{{
    piece?.open ? '○' : '●'
  }}</span>
</template>
