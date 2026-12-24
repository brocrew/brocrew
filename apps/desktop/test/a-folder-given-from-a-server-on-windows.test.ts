import { expect, it, vi } from 'vitest'
import { giveFactsForTest } from './lib/give-facts-fixture'

// The app runs on Windows, whatever computer runs this test.
vi.mock('node:path', async (original) => {
  const path = await original<typeof import('node:path')>()
  return { ...path.win32, posix: path.posix, win32: path.win32, default: path.win32 }
})

const { admitGive } = await import('../src/main/runtime/spawn-rails')

const askedFor = (cwd: string, folder: string): string | undefined => {
  const giver = {
    sessionId: 'giver',
    profileId: 'fictional-giver',
    provider: 'claude',
    cwd,
    approvalMode: 'ask',
  } as const
  let asked: string | undefined
  admitGive(
    {
      profile: 'fictional-baker',
      to: 'new',
      title: 'Bake',
      conversation_title: 'Bake',
      definition_of_done: 'Bread.',
      brief: 'Bake the bread.',
      connectionId: 'a-server',
      model: 'a-model',
      folder,
    },
    { ownerId: 'agent:giver' },
    giveFactsForTest(giver, 'claude', {
      checkFolder: (path) => {
        asked = path
        return { ok: true, path }
      },
    }),
  )
  return asked
}

it.each([
  ['/home/ana/shop', 'bread', '/home/ana/shop/bread'],
  ['/home/ana/shop', '../cellar', '/home/ana/cellar'],
  ['/home/ana/shop', '/srv/bakery', '/srv/bakery'],
  ['C:\\Users\\ana\\shop', 'bread', 'C:\\Users\\ana\\shop\\bread'],
])('from %s, the folder %s is %s', (cwd, folder, there) => {
  expect(askedFor(cwd, folder)).toBe(there)
})
