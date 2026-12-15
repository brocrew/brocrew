import { describe, expect, it, vi } from 'vitest'
import { ProfileExecutionRoster } from '../src/main/runtime/host-split/profile-execution-roster'
import type { ProfileExecutionRead } from '../src/main/profile-execution-file'

/**
 * How each profile runs its work is the roster's own state: a read goes in through `replace`, and
 * what the host asks of it (a profile's kind, a conversation's service, a worker's fields) comes
 * from that one read and its conflicts.
 */

const ADA = { id: 'id-ada', slug: 'ada', createdAt: 5 }

function aRoster(owned = true) {
  const written: unknown[] = []
  const moved = vi.fn()
  const roster = new ProfileExecutionRoster({
    deps: () =>
      ({
        store: {
          agentIdentities: () => [ADA],
          workerInItsPlace: () => null,
        },
        profileExecution: {
          owned,
          read: () => ({ readable: true, kept: { profiles: {} } }),
          write: (kept: unknown) => written.push(kept),
        },
      }) as never,
    moveTheListing: moved,
    workerTerminalAgreesWithRouting: () => true,
  })
  return { roster, written, moved }
}

const service: ProfileExecutionRead = {
  readable: true,
  kept: {
    profiles: {
      'id-ada': { kind: 'service', identityCreatedAt: 5, serviceConversation: 'sess_ada' },
    },
  },
}

describe('the profile execution roster', () => {
  it('starts with nothing kept: a profile is normal and no conversation is a service', () => {
    const { roster } = aRoster()
    expect(roster.read).toEqual({ readable: true, kept: { profiles: {} } })
    expect(roster.conflicts).toEqual([])
    expect(roster.profileKindOf('Ada')).toBe('normal')
    expect(roster.theServiceOf('sess_x', () => false)).toBeNull()
    // A conversation born as a service with nothing kept for it is a service that cannot be named.
    expect(roster.theServiceOf('sess_x', () => true)).toBe('unknown')
  })

  it('takes a replaced read as its own, and answers a profile’s kind and a service’s conversation from it', () => {
    const { roster, moved } = aRoster()
    roster.replace(service)
    expect(moved).toHaveBeenCalled()
    expect(roster.read).toBe(service)
    expect(roster.profileKindOf('Ada')).toBe('service')
    expect(roster.theServiceOf('sess_ada')).toBe('id-ada')
    expect(roster.theServiceOf('sess_other', () => false)).toBeNull()
  })

  it('knows no kind where what is kept cannot be read', () => {
    const { roster } = aRoster()
    roster.replace({ readable: false, why: 'it is damaged' })
    expect(roster.profileKindOf('Ada')).toBe('unknown')
    expect(roster.profileKindOf('Nobody')).toBe('unknown')
    expect(roster.workerFields('sess_w')).toEqual({})
  })

  it('refuses to keep an entry when this app does not own the file, and keeps it when it does', () => {
    const notOwner = aRoster(false)
    notOwner.roster.replace(service)
    expect(() => notOwner.roster.keepTheProfileEntry('id-ada', null, true)).toThrow()
    expect(notOwner.written).toEqual([])

    const owner = aRoster(true)
    owner.roster.replace(service)
    owner.roster.keepTheProfileEntry('id-ada', null, true)
    expect(owner.written).toEqual([{ profiles: {} }])
    expect(owner.roster.read).toEqual({ readable: true, kept: { profiles: {} } })
  })
})
