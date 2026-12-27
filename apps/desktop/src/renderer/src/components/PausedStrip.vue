<script setup lang="ts">
import { usePause } from '../composables/usePause'
import NoticeStrip from './NoticeStrip.vue'

const { paused, failed, act } = usePause()
</script>

<template>
  <NoticeStrip
    v-if="paused || failed"
    :words="failed || 'Paused. Nothing new starts.'"
    :action="paused ? 'Resume' : ''"
    action-cy="resume"
    data-cy="paused-strip"
    @act="act('resume')"
  />
</template>
