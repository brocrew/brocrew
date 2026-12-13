import { expect, it } from 'vitest'
import { createPrivatePluginPort } from '../src/main/plugins/managed-transport'

it.each([
  ['short', 'a'.repeat(63)],
  ['long', 'a'.repeat(65)],
  ['uppercase', 'A'.repeat(64)],
])('takes a %s downstream credential as given', (_label, credential) => {
  expect(() => createPrivatePluginPort({ url: 'http://127.0.0.1:1/mcp', credential })).not.toThrow()
})

it.each([
  'http://127.0.0.1:1/mcp?fictional=1',
  'https://127.0.0.1:1/mcp',
  'http://localhost:1/mcp',
  'http://127.0.0.1/mcp',
  'http://name:secret@127.0.0.1:1/mcp',
])('builds the port for a parseable URL the old endpoint policy refused: %s', (url) => {
  expect(() => createPrivatePluginPort({ url, credential: 'a'.repeat(64) })).not.toThrow()
})
