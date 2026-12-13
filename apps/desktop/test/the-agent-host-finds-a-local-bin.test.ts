import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../src/server/command', async (original) => ({
  ...(await original<typeof import('../src/server/command')>()),
  runAgentHost: vi.fn(async () => {}),
}))

const given = process.env['PATH']
afterEach(() => {
  process.env['PATH'] = given
})

it("puts ~/.local/bin, where Claude's own installer puts claude, before the PATH it was given", async () => {
  process.env['PATH'] = '/given/bin'
  await import('../src/server/main')
  expect(process.env['PATH']).toBe([join(homedir(), '.local', 'bin'), '/given/bin'].join(delimiter))
})
