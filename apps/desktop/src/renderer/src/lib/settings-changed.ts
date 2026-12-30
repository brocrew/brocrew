import { ref } from 'vue'

/** Counts what was set from outside the page General, so that an open page reads it again. */
export const settingsChanged = ref(0)
