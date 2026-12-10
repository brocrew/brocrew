import type { ApiKeyCheck } from '@brobot2/runtime/provider-module'
import { compatibilityConnectionId, type Provider, type ProviderConnection } from '@brobot2/shared'
import type { ConnectionKindView } from '../../shared/connection-views'
import { claudeApiKey, keyPolicy as claudeKeyPolicy, type ClaudeKeySeams } from './claude/api-key'
import {
  askedOnceAMoment,
  claudeSubscription,
  machineLoginHeld,
  type ClaudeSignInSeams,
} from './claude/subscription'
import { codexApiKey, keyPolicy as codexKeyPolicy } from './codex/api-key'
import {
  codexLoginIn,
  codexSignInHeld,
  codexSubscription,
  type CodexSubscriptionSeams,
} from './codex/subscription'
import type { ConnectionKind, KeyPolicy } from './kind'
import { checkOpencodeEndpoint, opencodeApiKey, opencodeLocal } from './opencode/model-endpoint'
import { serverKind } from './server-link'

/** Each provider's key kind, for a key that belongs to no connection yet. */
export const keyPolicies: Readonly<
  Record<'claude' | 'codex', KeyPolicy> & Partial<Record<Provider, KeyPolicy>>
> = {
  claude: claudeKeyPolicy,
  codex: codexKeyPolicy,
}

/**
 * Names the login a folder holds, for a provider whose refused sign-in is remembered per login;
 * absent: it is remembered once for the provider.
 */
export const loginReaders: Readonly<Partial<Record<Provider, (home: string) => string | null>>> = {
  codex: codexLoginIn,
}

/** One registered kind of connection: its piece, and what only the list of them needs. */
export interface RegisteredKind {
  readonly kind: ConnectionKind<unknown>
  /** Whether the sign-in a kind runs on is here now. A kind with a key is set up by its key. */
  readonly held?: () => boolean
  /** Drawn, but not offered to add, until that is switched on. */
  readonly offered?: false
  /** Asks the provider about a saved key, when a person asks for a check. */
  readonly checkKey?: (key: string, record: ProviderConnection) => Promise<ApiKeyCheck>
}

export interface KindSeams {
  readonly claude: ClaudeSignInSeams & ClaudeKeySeams
  readonly codex: CodexSubscriptionSeams
}

/** The registration: one entry per kind. */
export function registeredKinds({ claude, codex }: KindSeams): readonly RegisteredKind[] {
  return [
    {
      kind: claudeSubscription(claude),
      held: askedOnceAMoment(() => machineLoginHeld(claude.platform)),
    },
    { kind: claudeApiKey(claude), checkKey: (key) => claudeKeyPolicy.check(key) },
    {
      kind: codexSubscription(codex),
      held: () => codexSignInHeld(codex.paths),
    },
    { kind: codexApiKey(), checkKey: codexKeyPolicy.check },
    { kind: serverKind('claude'), offered: false },
    { kind: serverKind('codex'), offered: false },
    { kind: opencodeLocal },
    { kind: opencodeApiKey, checkKey: (key, record) => checkOpencodeEndpoint(record, key) },
  ]
}

/** The kind a recorded connection is of. Its record says how it signs in; nothing above reads that. */
export function kindIdOf(record: ProviderConnection): string {
  if (record.sshHost != null) return `${record.provider}-server`
  if (record.authMethod === 'none') return `${record.provider}-local`
  return `${record.provider}-${record.authMethod === 'api-key' ? 'api-key' : 'subscription'}`
}

/** The field a kind keeps hidden, which is the connection's own secret. */
export function secretField(kind: ConnectionKind<unknown>): string | undefined {
  return kind.fields.find((field) => field.secret)?.name
}

type Offers = Pick<ConnectionKindView, 'actions' | 'attention'>
const WITH_A_KEY: Offers = {
  actions: ['check', 'replace-key', 'rename', 'remove'],
  attention: { absent: 'API key needs attention', stale: 'Key refused' },
}
// The subscription is built in, so there is no removing it.
// It signs in on the server, not through this Mac, and is removed like any added connection.
const WITH_NO_LOCAL_LOGIN: Offers = {
  actions: ['check', 'rename', 'remove'],
  attention: { absent: 'Needs attention', stale: 'Needs attention' },
}
const WITH_A_SIGN_IN: Offers = {
  actions: ['check', 'sign-in', 'rename'],
  attention: { absent: 'Needs sign-in', stale: 'Needs sign-in' },
}

function offersFor(kind: ConnectionKind<unknown>): Offers & { connectionId?: string } {
  if (kind.onAServer) return WITH_NO_LOCAL_LOGIN
  const keyed = secretField(kind) !== undefined
  if (kind.modelUrl) return keyed ? WITH_A_KEY : WITH_NO_LOCAL_LOGIN
  return {
    connectionId: compatibilityConnectionId(kind.provider, keyed ? 'api-key' : 'sign-in'),
    ...(keyed ? WITH_A_KEY : WITH_A_SIGN_IN),
  }
}

/** A provider's kinds as data a screen draws. */
export function kindViews(
  kinds: readonly RegisteredKind[],
  provider: Provider,
): readonly ConnectionKindView[] {
  return kinds
    .filter(({ kind }) => kind.provider === provider)
    .map(({ kind, offered }) => ({
      id: kind.id,
      label: kind.label,
      fields: kind.fields,
      ...(kind.note === undefined ? {} : { note: kind.note }),
      ...(kind.help === undefined ? {} : { help: kind.help }),
      ...(offered === false ? { offered } : {}),
      signIn: kind.signIn !== undefined,
      ...offersFor(kind),
    }))
}

/** Whether a recorded connection can be used now: the built-in rows exist before they are set up. */
export function isSetUp(
  { kind, held }: RegisteredKind,
  record: ProviderConnection,
  hasKey: () => boolean,
): boolean {
  // An added connection is listed even without its key, so it can be given one again or removed.
  if (secretField(kind) !== undefined)
    return record.id !== compatibilityConnectionId(record.provider, 'api-key') || hasKey()
  return record.id !== compatibilityConnectionId(record.provider, 'sign-in') || held?.() !== false
}
