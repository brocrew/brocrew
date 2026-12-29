import { shallowRef } from 'vue'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import type { AttentionWords, ConnectionKindView } from '../../../shared/connection-views'
import type { OfferedConnection } from '../../../shared/provider-launch'
import type { AuthState } from '../../../shared/runtime-ipc'

export const SETTING_UP_SERVER = 'Setting up on the server…'

/** Whether a kind is set up by a key a person types. */
export const takesAKey = (kind: ConnectionKindView): boolean =>
  kind.fields.some((field) => field.secret)

/** Whether a kind asks for a key and nothing else. */
export const takesAKeyAlone = (kind: ConnectionKindView): boolean =>
  kind.fields.length === 1 && takesAKey(kind)

/**
 * Whether a kind runs on the program's own sign-in, whether or not this app can start that sign-in
 * (`signIn`). A kind with no key need not: it may take an address alone.
 */
export const runsOnSignIn = (kind: ConnectionKindView): boolean => kind.actions.includes('sign-in')

/** Whether a kind's agents run on a server, whose address its form asks for. */
export const runsOnAServer = (kind: ConnectionKindView): boolean =>
  kind.fields.some(({ name }) => name === 'host')

/** The name offered for a new connection: its kind's, numbered where that is taken. */
export function freeName(label: string, listed: readonly { readonly name: string }[]): string {
  const taken = new Set(listed.map((row) => row.name.toLowerCase()))
  let name = label
  for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${label} ${number}`
  return name
}

/** The mark a kind's controls carry. */
export const kindMark = (kind: ConnectionKindView): string =>
  runsOnSignIn(kind) ? 'sign-in' : takesAKey(kind) ? 'api-key' : kind.id

/** What a kind's first-run tile says. */
export const kindSays = (kind: ConnectionKindView): string | null =>
  runsOnSignIn(kind) ? 'Sign in with your account.' : takesAKeyAlone(kind) ? 'Paste a key.' : null

/** Where a connection stands, in the words its Providers row and every picker show. */
export function statusSaid(
  /** Its kind's own words; `undefined` until the kinds are read. */
  attention: AttentionWords | undefined,
  auth: AuthState | null | undefined,
): string {
  if (auth?.state === 'usable') return 'Ready'
  if (auth?.state === 'unknown') return "Couldn't check"
  if (auth?.state !== 'absent' && auth?.state !== 'stale') return 'Not checked'
  return attention?.[auth.state] ?? 'Not checked'
}

/** What a server whose link failed says, wherever a person meets it. */
const serverNotReached = (name: string): string => `Can't connect to ${name}.`

/** What a connection checked on its own says for itself; null where its status label says it. */
export function serverSays(said: AuthState, name: string, named = 'server'): string | null {
  if (said.state === 'unknown' && said.linkFailed)
    return [serverNotReached(name), said.hint].filter(Boolean).join(' ')
  if ((said.state === 'absent' || said.state === 'unknown') && said.server) return said.reason
  // The check itself failed, so the server said nothing.
  return said.state === 'unknown' ? `Couldn't check the ${named}. Try again.` : null
}

/** What to say of a connection whose server can't be used now; null where that is not so. */
export function unreachedSaid({
  auth,
  name,
  sshHost,
}: Pick<OfferedConnection, 'auth' | 'name' | 'sshHost'>): string | null {
  if (auth?.state !== 'unknown' || auth.server === undefined) return null
  // ssh's own line, or only a state, says less than the name. Any other reason says what to do.
  return sshHost !== undefined && (auth.linkFailed || auth.server === 'disconnected')
    ? serverNotReached(name)
    : auth.reason
}

export interface ConnectionKinds {
  /** A kind's own status words; `undefined` until known. */
  attention(provider: Provider, kind: string): AttentionWords | undefined
  /** A provider's kinds of connection, `null` until they are read. */
  of(provider: Provider): readonly ConnectionKindView[] | null
  /** Reads them unless they are held; a read that failed is asked again. */
  read(provider: Provider): Promise<void>
  /** The built-in connection of the kind set up that way; `undefined` until known. */
  builtIn(
    provider: Provider,
    method: Exclude<ProviderConnection['authMethod'], 'none'>,
  ): string | undefined
  /** Whether this is a built-in connection of the provider, whichever kind; `false` until known. */
  isBuiltIn(provider: Provider, connectionId: string): boolean
  /** Whether this connection is set up by the program's sign-in; `undefined` until known. */
  signsIn(provider: Provider, connectionId: string): boolean | undefined
}

type KindsBridge = Pick<ClientProviderApi, 'connectionKinds'>

function kindsFor(client: KindsBridge): ConnectionKinds {
  const read = shallowRef<Partial<Record<Provider, readonly ConnectionKindView[]>>>({})
  const asking = new Map<Provider, Promise<void>>()
  function ask(provider: Provider): Promise<void> {
    if (read.value[provider] !== undefined) return Promise.resolve()
    let going = asking.get(provider)
    if (!going) {
      going = (async () => {
        const kinds = await client.connectionKinds(provider)
        read.value = { ...read.value, [provider]: kinds }
      })().finally(() => asking.delete(provider))
      asking.set(provider, going)
    }
    return going
  }
  function of(provider: Provider): readonly ConnectionKindView[] | null {
    const held = read.value[provider]
    // A picker asks as it draws; one that fails is asked again by the next to need it.
    if (held === undefined && !asking.has(provider)) ask(provider).catch(() => {})
    return held ?? null
  }
  return {
    of,
    read: ask,
    attention: (provider, id) => of(provider)?.find((kind) => kind.id === id)?.attention,
    builtIn: (provider, method) =>
      of(provider)?.find(method === 'api-key' ? takesAKey : runsOnSignIn)?.connectionId,
    isBuiltIn: (provider, connectionId) =>
      of(provider)?.some((kind) => kind.connectionId === connectionId) === true,
    signsIn: (provider, connectionId) =>
      of(provider)?.some((kind) => runsOnSignIn(kind) && kind.connectionId === connectionId),
  }
}

const byClient = new WeakMap<KindsBridge, ConnectionKinds>()

/** The kinds a provider offers don't change while the app runs, so the window reads them once. */
export function connectionKindsOf(client: KindsBridge): ConnectionKinds {
  let kinds = byClient.get(client)
  if (!kinds) {
    kinds = kindsFor(client)
    byClient.set(client, kinds)
    // Read now: which connection is built in is asked as soon as any screen asks about one.
    for (const provider of SUPPORTED_PROVIDERS) kinds.of(provider)
  }
  return kinds
}
