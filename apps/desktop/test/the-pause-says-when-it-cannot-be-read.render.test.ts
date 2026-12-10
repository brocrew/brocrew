import { afterEach, expect, it } from 'vitest'
import { usePause } from '../src/renderer/src/composables/usePause'

const here = globalThis as { window?: unknown }

afterEach(() => {
  delete here.window
})

it('a pause that cannot be read says so, with what to do', async () => {
  here.window = {
    api: {
      runtime: {
        pause: async () => {
          throw new Error("Error invoking remote method 'runtime:command': Error: No answer.")
        },
      },
    },
  }
  const { failed, read } = usePause()
  await read()
  expect(failed.value).toBe('No answer. Try again.')
})
