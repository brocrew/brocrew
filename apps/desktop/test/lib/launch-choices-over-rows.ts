import type { ProviderConnection } from '@brobot2/shared'
import { kindFixtureOf } from '../../look/fixtures/connection-reads'
import { providerLaunchChoices } from '../../src/main/models/launch'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { AuthState } from '../../src/shared/runtime-ipc'

const row = (method: 'sign-in' | 'api-key', name: string): ProviderConnection => ({
  id: `claude:${method}`,
  provider: 'claude',
  name,
  authMethod: method,
  credentialSource: method === 'sign-in' ? 'provider-sign-in' : 'provider-api-key',
  enabled: true,
})
export const SUBSCRIPTION = row('sign-in', 'Subscription')
export const KEY = row('api-key', 'Team key')
export const SERVER: ProviderConnection = {
  ...SUBSCRIPTION,
  id: 'fictional-box',
  name: 'Build box',
  sshHost: 'build-box',
}
export const MODEL = 'fictional-model'
export const ANOTHER_MODEL = 'fictional-other-model'

export const usable: AuthState = { state: 'usable', login: 'account', expiresAt: null }
export const signedOut = {
  state: 'absent',
  reason: 'Fictional sign-in is gone.',
  why: 'no-login',
} as const satisfies AuthState
export const away: AuthState = {
  state: 'unknown',
  reason: 'Disconnected.',
  server: 'disconnected',
}

/**
 * A subscription beside a key, and a server where asked for. Each stands as it does when the answer
 * is given, after the wait for the connection asked about, and starts on the pick kept when asked.
 */
export function subscriptionBesideAKey(
  wait: (connectionId: string) => Promise<void> | undefined,
  rows: readonly ProviderConnection[] = [SUBSCRIPTION, KEY],
) {
  const stands = Object.fromEntries(rows.map(({ id }): [string, AuthState] => [id, usable]))
  const kept = { pick: MODEL, on: SUBSCRIPTION.id }
  const read: ClientProviderApi['providerLaunchChoices'] = async ({ provider, connectionId }) => {
    if (provider !== 'claude') throw new Error('Fictional provider that is not set up.')
    const id = connectionId ?? kept.on
    const lastPicked = { model: kept.pick, effort: null }
    await wait(id)
    return {
      ...providerLaunchChoices(
        {
          provider,
          notAsked: null,
          standIn: null,
          lastPicked,
          startsOn: null,
          models: [MODEL, ANOTHER_MODEL].map((model) => ({
            id: model,
            label: model,
            addedBy: 'the-provider',
          })),
        },
        stands[id]!,
      ),
      connections: rows.map((one) => ({
        ...one,
        kind: kindFixtureOf(one),
        auth: stands[one.id]!,
      })),
      defaultConnectionId: id,
    }
  }
  return { read, stands, kept }
}
