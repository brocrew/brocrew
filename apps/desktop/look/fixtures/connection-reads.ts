import { compatibilityConnectionId, type Provider, type ProviderConnection } from '@brobot2/shared'
import type { ConnectionKindView, ConnectionView } from '../../src/shared/connection-views'
import type { ApiKeyStatus, AuthState } from '../../src/shared/runtime-ipc'

/** What a kind's connections offer and say, as the host supplies it. */
export function offersFixture(keyed: boolean): Pick<ConnectionKindView, 'actions' | 'attention'> {
  return keyed
    ? {
        actions: ['check', 'replace-key', 'rename', 'remove'],
        attention: { absent: 'API key needs attention', stale: 'Key refused' },
      }
    : {
        actions: ['check', 'sign-in', 'rename'],
        attention: { absent: 'Needs sign-in', stale: 'Needs sign-in' },
      }
}

/** The kind a recorded connection is of, as the host says it. */
export const kindFixtureOf = (row: Pick<ProviderConnection, 'provider' | 'authMethod'>): string =>
  row.authMethod === 'none'
    ? `${row.provider}-local`
    : `${row.provider}-${row.authMethod === 'api-key' ? 'api-key' : 'subscription'}`

/** The two kinds each provider offers, as the host supplies them. */
export function connectionKindFixtures(provider: Provider): ConnectionKindView[] {
  return [
    {
      id: `${provider}-subscription`,
      label: 'Subscription',
      fields: [],
      // As the host says it: Claude Code is signed in outside this app.
      signIn: provider !== 'claude',
      connectionId: compatibilityConnectionId(provider, 'sign-in'),
      ...offersFixture(false),
    },
    {
      id: `${provider}-api-key`,
      label: 'API key',
      fields: [{ name: 'key', label: 'API key', secret: true }],
      signIn: false,
      connectionId: compatibilityConnectionId(provider, 'api-key'),
      ...offersFixture(true),
    },
  ]
}

/** The remote server kind as the host sends it: drawn on its rows, offered to add once `shown`. */
export function serverKindFixture(provider: Provider, shown = false): ConnectionKindView {
  return {
    ...(shown ? {} : { offered: false as const }),
    id: `${provider}-server`,
    label: 'Remote server',
    fields: [
      { name: 'host', label: 'Server', secret: false, placeholder: 'build-box or you@host' },
    ],
    note: 'First run `ssh <server>` once in Terminal.',
    help: { label: 'Help', url: 'https://brocrew.app/help/remote-server' },
    signIn: false,
    actions: ['check', 'rename', 'remove'],
    attention: { absent: 'Needs attention', stale: 'Needs attention' },
  }
}

/** A kind that takes an address alone: nothing to sign in to and no key to keep. */
export function localKindFixture(provider: Provider): ConnectionKindView {
  return {
    id: `${provider}-local`,
    label: 'Local model',
    fields: [{ name: 'baseUrl', label: 'Address', secret: false }],
    signIn: false,
    actions: ['check', 'rename', 'remove'],
    attention: { absent: 'Needs attention', stale: 'Needs attention' },
  }
}

/** A kind that takes an address and the person's own key for it. */
export function endpointKindFixture(provider: Provider): ConnectionKindView {
  return {
    id: `${provider}-endpoint`,
    label: 'Own key',
    fields: [
      { name: 'baseUrl', label: 'Address', secret: false },
      { name: 'key', label: 'API key', secret: true, placeholder: 'Paste the API key' },
    ],
    signIn: false,
    ...offersFixture(true),
  }
}

interface Records {
  providerConnections(): Promise<readonly ProviderConnection[]>
  apiKeyStatus(input: { provider: Provider }): Promise<ApiKeyStatus>
  checkProviderAuth(input: {
    provider: Provider
    profileId: string
    connectionId: string
  }): Promise<AuthState>
}

/** What a DOM test's bridge wraps as it is installed, however often it was copied and installed. */
function unwrapped<T>(ask: T): T {
  const inner = (ask as { wrappedAnswer?: T }).wrappedAnswer
  return inner === undefined ? ask : unwrapped(inner)
}

/**
 * A test's mock answers here without counting as a call the screen made. A mock is looked through
 * first: a spy carries its original's own properties too.
 */
function quietly<T>(ask: T): T {
  const held = ask as { getMockImplementation?: () => T | undefined; wrappedAnswer?: T }
  const next = held.getMockImplementation ? held.getMockImplementation() : held.wrappedAnswer
  return next === undefined || next === ask ? ask : quietly(next)
}

/**
 * The host's set-up list over a made-up bridge's own records: a subscription unless it was never
 * signed in, the built-in key once one is saved, and every added key. A start with nothing picked
 * is marked as the host marks it: the subscription, else the built-in key.
 */
export async function connectionViewFixtures(
  runtime: Records,
  provider?: Provider,
): Promise<ConnectionView[]> {
  const records = (await quietly(runtime.providerConnections)()).filter(
    (row) => provider === undefined || row.provider === provider,
  )
  const listed = await Promise.all(
    records.map(async (row) => {
      // A bridge that can't be asked about a sign-in or a key lists what it records.
      if (row.authMethod === 'sign-in') {
        if (!runtime.checkProviderAuth) return true
        const auth = await quietly(runtime.checkProviderAuth)({
          provider: row.provider,
          profileId: 'brobot',
          connectionId: row.id,
        })
        if (auth.state === 'absent') return (auth.why ?? 'no-login') !== 'no-login'
        return !(auth.state === 'usable' && auth.login === 'api-key')
      }
      if (row.id !== compatibilityConnectionId(row.provider, 'api-key')) return true
      if (!runtime.apiKeyStatus) return false
      return (await quietly(runtime.apiKeyStatus)({ provider: row.provider })).set
    }),
  )
  const held = records.filter((_, index) => listed[index])
  const unpicked = (of: Provider): string | undefined =>
    (['sign-in', 'api-key'] as const)
      .map((method) => compatibilityConnectionId(of, method))
      .find((id) => held.some((row) => row.id === id))
  return held.map((row) => ({
    id: row.id,
    provider: row.provider,
    kind: `${row.provider}-${row.authMethod === 'api-key' ? 'api-key' : 'subscription'}`,
    name: row.name,
    description: row.description ?? null,
    status: { state: 'unknown', reason: 'Not asked.' },
    ...(row.id === unpicked(row.provider) ? { isDefault: true as const } : {}),
  }))
}

/** The reads this file made, so a bridge copied from another is given its own. */
const madeUp = new WeakSet<object>()

/** Gives a made-up bridge that has only records the two reads a screen draws connections from. */
export function suppliesConnectionReads(runtime: Record<string, unknown>): void {
  const supply = (name: string, read: (provider: Provider) => Promise<unknown>) => {
    const held = runtime[name]
    // A read a test wrote itself stays.
    if (held !== undefined && !madeUp.has(unwrapped(held) as object)) return
    madeUp.add(read)
    runtime[name] = read
  }
  supply('connectionKinds', async (provider) => connectionKindFixtures(provider))
  supply('connectionViews', async (provider) =>
    connectionViewFixtures(runtime as unknown as Records, provider),
  )
}
