import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { defineConfig } from 'vitest/config'
import desktop from './apps/desktop/vitest.config'
import { THE_GUARD, theTestsEnv } from './scripts/lib/tests-run-in-a-fictional-home.mjs'

process.env.PLANX_FILE = resolve(tmpdir(), 'planx.jsonl')
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --require ${resolve(import.meta.dirname, 'apps/desktop/test/helpers/plan-recorder.cjs')}`

// Every project's tests run in a fictional home, and refuse to run where they can see the real one.
const sealed = { env: theTestsEnv(), setupFiles: [THE_GUARD] }
const warmSearchFixture = 'test/profile-past-work-performance.test.ts'

export const desktopProject = {
  ...desktop,
  root: resolve(import.meta.dirname, 'apps/desktop'),
  test: {
    ...desktop.test,
    exclude: [...desktop.test!.exclude!, warmSearchFixture],
  },
}

// Root Vitest config using per-package projects (layered, node-environment tests).
// Renderer/component tests are intentionally out of scope for Step 0.
export default defineConfig({
  test: {
    globalSetup: [resolve(import.meta.dirname, 'apps/desktop/test/helpers/plan-report.ts')],
    projects: [
      {
        test: {
          name: 'shared',
          root: './packages/shared',
          environment: 'node',
          ...sealed,
          include: ['test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'runtime',
          root: './packages/runtime',
          environment: 'node',
          ...sealed,
          include: ['test/**/*.test.ts'],
        },
      },
      // The desktop package configures itself (apps/desktop/vitest.config.ts): one of its tests
      // renders a component, which needs the Vue plugin — and the plugin belongs in the package
      // that already depends on it.
      desktopProject,
      {
        root: desktopProject.root,
        test: {
          name: 'past-work-performance',
          environment: 'node',
          ...sealed,
          include: [warmSearchFixture],
          // Run the wall-clock benchmark after the parallel test workers finish.
          sequence: { groupOrder: 1 },
        },
      },
      ...(process.env.BROCREW_VITEST_NODE_ONLY === '1'
        ? []
        : [
            // The Windows Node jobs skip loading the browser config before project filtering.
            './apps/desktop/vitest.dom.config.ts',
          ]),
      {
        // Tooling that guards the live smokes — plain ESM, so `.mjs` tests live next to it.
        test: {
          name: 'scripts',
          root: './scripts',
          environment: 'node',
          ...sealed,
          include: ['test/**/*.test.mjs'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts', 'apps/desktop/src/main/db/**/*.ts'],
    },
  },
})
