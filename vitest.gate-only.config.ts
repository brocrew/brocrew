import { defineConfig } from 'vitest/config'
import { THE_GUARD, theTestsEnv } from './scripts/lib/tests-run-in-a-fictional-home.mjs'

// As every other project's: a fictional home, and no run where the real one can be seen.
const sealed = { env: theTestsEnv(), setupFiles: [THE_GUARD] }

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'gate-only-desktop',
          root: './apps/desktop',
          environment: 'node',
          ...sealed,
          include: ['gate-only/**/*.test.ts'],
          // ⚑ The desktop project's own bound, for the same reason (`apps/desktop/vitest.config.ts`).
          testTimeout: 60_000,
        },
      },
    ],
  },
})
