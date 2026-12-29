import { watch } from 'vue'

const STEPS = ['let go', 'words', 'taken', 'first sign', 'end'] as const
type Step = (typeof STEPS)[number]

/**
 * One line in the log for each request the person makes of their assistant: how many milliseconds
 * after letting go, or after the words where they were typed, each step came. Nothing of what was
 * said is in it.
 */
export function useAssistantTimes(now: {
  /** Its program has the words. */
  isTaken: () => boolean
  /** Something of the model's came after them. */
  isAnswering: () => boolean
  isAtRest: () => boolean
}) {
  let at: Partial<Record<Step, number>> | null = null

  function write(): void {
    if (at === null) return
    const from = at['let go'] ?? at.words!
    const steps = STEPS.map((step) => {
      const came = at![step]
      return `${step} ${came === undefined ? '-' : String(Math.round(came - from))}`
    })
    console.info(`assistant request, ms: ${steps.join(', ')}`)
    at = null
  }
  const reached = (step: Step): void => {
    if (at !== null) at[step] ??= performance.now()
  }
  watch(now.isTaken, (is) => is && reached('taken'))
  watch(now.isAnswering, (is) => is && reached('first sign'))
  watch(now.isAtRest, (is) => {
    if (!is || at?.taken === undefined) return
    reached('end')
    write()
  })

  /** New words; a request still open is written as far as it came. */
  return (letGoAt?: number): void => {
    write()
    at = { ...(letGoAt === undefined ? {} : { 'let go': letGoAt }), words: performance.now() }
  }
}
