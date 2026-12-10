import { expect, it } from 'vitest'
import { identityUse } from '../src/shared/agent-roster'

it('gives an identity with no history an entry saying so, and invents none', () => {
  // Two history rows against one identity also exercise different list lengths.
  const one = identityUse(
    [{ id: 'aid:solo', slug: 'solo', provider: null } as never],
    [
      {
        identityId: 'aid:ghost',
        conversations: 4,
        startedOn: { claude: 4, codex: 0, opencode: 0 },
      },
      {
        identityId: 'aid:other-ghost',
        conversations: 9,
        startedOn: { claude: 0, codex: 9, opencode: 0 },
      },
    ],
    new Set(),
    new Set(),
  )
  expect(one).toEqual([
    {
      slug: 'solo',
      conversations: 0,
      thisAppMintsIt: false,
      isLaunching: false,
      isStarting: false,
      runsOn: { provider: null, from: 'nothing-yet' },
    },
  ])
})
