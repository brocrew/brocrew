import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { buildLineage } from '../src/main/recovery/database-facts'

it('keeps numbered migrations within the last shipped build', async () => {
  const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
  const numbered = await buildLineage(migrations)
  expect(
    numbered.length,
    'A new numbered migration makes older builds refuse the workspace; add columns the ssh_host way instead.',
  ).toBeLessThanOrEqual(40)
})
