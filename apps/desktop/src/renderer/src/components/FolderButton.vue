<!-- The press that shows a file or folder in the file manager; the slot holds its words. -->
<template>
  <button class="act" type="button">
    <svg class="icon"><use href="#i-folder" /></svg>
    <slot />
  </button>
</template>

<style scoped src="../styles/disk-file-action.css"></style>
