import { join } from 'node:path'
import { expect, it } from 'vitest'
import { aDoor } from './helpers/a-door'

it('launches a recorded connection on its provider and refuses one that is not saved', async () => {
  const door = aDoor(() => '/fictional')
  const connection = door.chosen('codex')

  const launched = await door.launch(connection.id, 'fern')

  expect(launched.runtime.provider).toBe('codex')
  expect(launched.folder).toBe(join('/fictional', 'provider-homes', 'fern', 'codex'))
  expect(() => door.chosen('claude', 'claude:not-saved')).toThrow()
  expect(() => door.chosen('claude', 'codex:sign-in')).toThrow()
})
