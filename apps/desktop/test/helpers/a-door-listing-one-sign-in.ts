import type { doorOver } from './test-host'

/** The door, listing one Claude sign-in, so a refusal has a connection to offer. */
export function listingOneSignIn(door: ReturnType<typeof doorOver>): ReturnType<typeof doorOver> {
  return {
    ...door,
    connections: {
      ...door.connections,
      list: () => [
        {
          id: 'claude:sign-in',
          provider: 'claude',
          kind: 'sign-in',
          name: 'Fictional sign-in',
          status: { state: 'usable', expiresAt: null },
        },
      ],
    },
  }
}
