import { readFileSync } from 'node:fs'
import { isRef, toRaw } from 'vue'
import type { PersonsQueue } from '../../src/shared/persons-published'
import { useQueueReading } from '../../src/renderer/src/composables/useQueueReading'
import { codeWithoutProse } from './prose-spans'

const renderer = new URL('../../src/renderer/src/', import.meta.url)

type ScreenModule =
  | 'useRuntimeAttention'
  | 'useRuntimeNavigation'
  | 'useRuntimeQueueActions'
  | 'useRuntimeScreenReadings'
  | 'useFrontDoorResolve'
  | 'useRuntimeConversations'

export function readScreenModules(...modules: ScreenModule[]): string {
  return modules
    .map((name) => readFileSync(new URL(`composables/${name}.ts`, renderer), 'utf8'))
    .map((source) => source.replace(/^ {2}/gm, ''))
    .join('\n')
}

export function runtimeScreenCode(): string {
  const frame = 'components/RuntimeScreen.vue'
  const files = [
    'composables/useRuntimeNavigation.ts',
    'composables/useRuntimeAttention.ts',
    'composables/useRuntimeScreenReadings.ts',
    'composables/useRuntimeQueueActions.ts',
    'composables/useFrontDoorResolve.ts',
    'composables/useRuntimeConversations.ts',
  ]
  const code = (file: string): string =>
    codeWithoutProse(file, readFileSync(new URL(file, renderer), 'utf8'))
  return [code(frame), ...files.map((file) => code(file).replace(/^ {2}/gm, ''))].join('\n')
}

/** The names of the refs the shared queue reading keeps. */
export const QUEUE_READING_REFS = Object.entries(useQueueReading())
  .filter(([, part]) => isRef(part))
  .map(([name]) => name)

/**
 * The shared queue reading the screen's look folds each read into, over a test's own `{ value }`
 * refs: they are handed in before each read and written back after it.
 */
export function queueReadingFor(refs: Record<string, { value: unknown }>) {
  const reading = useQueueReading()
  const shared: [string, { value: unknown }][] = []
  for (const [name, part] of Object.entries(reading)) {
    if (isRef(part) && name in refs) shared.push([name, part as { value: unknown }])
  }
  return {
    lists: reading.lists,
    take(queue: PersonsQueue | null): void {
      for (const [name, ref] of shared) ref.value = refs[name]!.value
      reading.take(queue)
      for (const [name, ref] of shared) refs[name]!.value = toRaw(ref.value)
    },
  }
}
