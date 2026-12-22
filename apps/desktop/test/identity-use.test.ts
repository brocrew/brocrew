import { describe, expect, it } from 'vitest'
import { identityUse } from '../src/shared/agent-roster'

describe('558 · every identity he has', () => {
  describe('§2 · the read', () => {
    it('⚑ the fold gives an identity with no history an entry saying so, and invents none', () => {
      // Use different list lengths to exercise matching by identity ID.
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
  })

  describe('§3 · the removal', () => {
    it('⚑ 724 · the fold reads the starting set beside the launching one, and neither for the other', () => {
      const identity = { id: 'aid:solo', slug: 'solo' } as never
      expect(identityUse([identity], [], new Set(['solo']), new Set())).toMatchObject([
        {
          isLaunching: true,
          isStarting: false,
        },
      ])
      expect(identityUse([identity], [], new Set(['solo']), new Set(['solo']))).toMatchObject([
        {
          isLaunching: true,
          isStarting: true,
        },
      ])
    })
  })
})
