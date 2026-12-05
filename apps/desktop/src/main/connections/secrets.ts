import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compatibilityConnectionId,
  providerDescriptor,
  SUPPORTED_PROVIDERS,
  type Provider,
} from '@brobot2/shared'
import type { ApiKeyStatus } from '../../shared/runtime-ipc'
import type { SealedApiKeys } from '../database/sealed-api-keys'
import { writeAtomically } from '../recovery/files'
import { ApiKeyUnreadableError, SAVED_KEY_UNREADABLE } from '../../shared/api-key-error'
import type { SavedProviderKey } from '../../shared/saved-provider-key'
export { ApiKeyUnreadableError } from '../../shared/api-key-error'

/**
 * Saved API keys, one per connection, in the clear, readable by the person's own account only.
 * The built-in key connection's is recorded under its provider's name, where an older build finds it.
 */
export const API_KEYS_FILE = 'api-keys.json'

export function whyNotAKey(key: string): string | null {
  if (key.trim() === '') return 'Enter the key, or remove the one that is saved.'
  if (/\s/.test(key.trim())) {
    return 'Paste the key without spaces.'
  }

  if (!/^[\x21-\x7e]+$/.test(key.trim())) {
    return 'That does not look like an API key. Paste it exactly as your provider shows it.'
  }
  return null
}

/** The built-in key connection of a provider, which a caller that names none means. */
const builtIn = (provider: Provider): string => compatibilityConnectionId(provider, 'api-key')
const everyBuiltIn = (): string[] => SUPPORTED_PROVIDERS.map(builtIn)
/** The one name the file records a connection's key under. */
const recordName = (connectionId: string): string =>
  SUPPORTED_PROVIDERS.find((provider) => builtIn(provider) === connectionId) ?? connectionId

type KeysFile = {
  /** By record name. */
  keys: Record<string, SavedProviderKey>
  /** Record names of connections whose key was in a file that couldn't be read, until saved again or removed. */
  cantRead?: string[]
}

export class ApiKeys {
  private readonly path: string
  private readonly changes = new Map<string, number>()
  private readonly lastSetAt = new Map<string, number>()
  private writes: Promise<unknown> = Promise.resolve()
  /** The last file read or written; `null` when it can't be read. */
  private seen: KeysFile | null = { keys: {} }
  private readonly legacy = new Set<Provider>()
  private reading = 0

  private constructor(
    userData: string,
    private readonly clock: () => number = Date.now,
    /** A key an earlier version sealed: it is never opened, and can't be used until saved again. */
    private readonly sealed: SealedApiKeys = {
      hasSealedApiKey: () => false,
      forgetSealedApiKey: async () => {},
    },
    /** Every connection that takes a key: whose key an unreadable file may have held. */
    private readonly keyConnections: () => readonly string[] = everyBuiltIn,
  ) {
    this.path = join(userData, API_KEYS_FILE)
    for (const provider of SUPPORTED_PROVIDERS) {
      if (sealed.hasSealedApiKey(provider)) this.legacy.add(provider)
    }
  }

  static async open(
    userData: string,
    clock: () => number = Date.now,
    sealed?: SealedApiKeys,
    keyConnections?: () => readonly string[],
  ): Promise<ApiKeys> {
    const keys = new ApiKeys(userData, clock, sealed, keyConnections)
    await keys.observe()
    return keys
  }

  /** Event delivery reads metadata only; credential reads and Settings refresh it off-thread. */
  status(provider: Provider, connectionId = builtIn(provider)): ApiKeyStatus {
    return this.statusOf(provider, connectionId, this.seen)
  }

  async refreshStatus(provider: Provider, connectionId = builtIn(provider)): Promise<ApiKeyStatus> {
    const file = await this.observe()
    return this.statusOf(provider, connectionId, file)
  }

  private statusOf(provider: Provider, connectionId: string, file: KeysFile | null): ApiKeyStatus {
    const spends = providerDescriptor(provider).apiKey.spendsToken
      ? { aCheckSpendsAToken: true as const }
      : {}
    const entry = file?.keys[recordName(connectionId)]
    if (entry !== undefined)
      return { provider, set: true, setAt: entry.setAt, inUse: true, ...spends }
    if (!this.cantBeUsed(provider, connectionId, file))
      return { provider, set: false, setAt: null, inUse: false, ...spends }
    return this.unreadable(provider)
  }

  private unreadable(provider: Provider): ApiKeyStatus {
    return {
      provider,
      set: true,
      setAt: null,
      inUse: false,
      readState: 'unreadable',
      unreadableReason: SAVED_KEY_UNREADABLE,
      ...(providerDescriptor(provider).apiKey.spendsToken
        ? { aCheckSpendsAToken: true as const }
        : {}),
    }
  }

  async read(provider: Provider, connectionId = builtIn(provider)): Promise<string | null> {
    return (await this.current(provider, connectionId))?.key ?? null
  }

  revision(provider: Provider, connectionId = builtIn(provider)): number {
    return this.changes.get(connectionId) ?? 0
  }

  /** Read the current credential without blocking the app's event loop. */
  async current(
    provider: Provider,
    connectionId = builtIn(provider),
  ): Promise<SavedProviderKey | null> {
    const file = await this.observe()
    const entry = file?.keys[recordName(connectionId)]
    if (entry !== undefined) return entry
    if (this.cantBeUsed(provider, connectionId, file)) throw new ApiKeyUnreadableError(provider)
    return null
  }

  async set(
    provider: Provider,
    key: string,
    connectionId = builtIn(provider),
  ): Promise<string | null> {
    const why = whyNotAKey(key)
    if (why !== null) return why
    this.changed(connectionId)
    const name = recordName(connectionId)
    try {
      await this.change((file) => {
        const previous = Math.max(
          this.lastSetAt.get(connectionId) ?? -1,
          file.keys[name]?.setAt ?? -1,
        )
        const setAt = Math.max(this.clock(), previous + 1)
        file.keys[name] = { key: key.trim(), setAt }
        file.cantRead = file.cantRead?.filter((one) => one !== name)
        this.lastSetAt.set(connectionId, setAt)
        return true
      })
    } catch {
      return 'Couldn’t save the key. Try again.'
    }
    await this.forgetSealed(provider, connectionId)
    return null
  }

  async remove(provider: Provider, connectionId = builtIn(provider)): Promise<boolean> {
    this.changed(connectionId)
    let had = this.sealedBefore(provider, connectionId)
    const name = recordName(connectionId)
    await this.change((file) => {
      const setAt = file.keys[name]?.setAt
      if (setAt === undefined && !file.cantRead?.includes(name)) return false
      if (setAt !== undefined && setAt !== null) this.lastSetAt.set(connectionId, setAt)
      delete file.keys[name]
      file.cantRead = file.cantRead?.filter((one) => one !== name)
      had = true
      return true
    })
    await this.forgetSealed(provider, connectionId)
    return had
  }

  /** A sealed key is the built-in key connection's. */
  private sealedBefore(provider: Provider, connectionId: string): boolean {
    return connectionId === builtIn(provider) && this.legacy.has(provider)
  }

  private async forgetSealed(provider: Provider, connectionId: string): Promise<void> {
    if (connectionId !== builtIn(provider)) return
    await this.sealed.forgetSealedApiKey(provider)
    this.legacy.delete(provider)
  }

  /** Saved, but sealed by an earlier version or in a file that couldn't be read. */
  private cantBeUsed(provider: Provider, connectionId: string, file: KeysFile | null): boolean {
    // The program's own sign-in takes no key, so no key of its can be unreadable.
    if (connectionId === compatibilityConnectionId(provider, 'sign-in')) return false
    return (
      file === null ||
      file.cantRead?.includes(recordName(connectionId)) === true ||
      this.sealedBefore(provider, connectionId)
    )
  }

  private changed(connectionId: string): void {
    this.changes.set(connectionId, (this.changes.get(connectionId) ?? 0) + 1)
  }

  /** `null` when the file exists and can't be read; a missing file holds no keys. */
  private async file(): Promise<KeysFile | null> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { keys: {} } : null
    }
    try {
      return keysFileOf(JSON.parse(text))
    } catch {
      return null
    }
  }

  private async observe(): Promise<KeysFile | null> {
    const reading = ++this.reading
    const writes = this.writes
    await writes
    const file = await this.file()
    // A later read or a durable mutation owns the projection, never a superseded observation.
    if (reading === this.reading && writes === this.writes) this.seen = file
    return file
  }

  /**
   * Every change to the file goes through one queue, so two connections' writes never drop each
   * other's key. An unreadable file is copied aside, never overwritten unseen.
   */
  private change(edit: (file: KeysFile) => boolean): Promise<void> {
    const work = this.writes.then(async () => {
      const read = await this.file()
      const file: KeysFile =
        read === null
          ? { keys: {}, cantRead: this.keyConnections().map(recordName) }
          : { ...read, keys: { ...read.keys } }
      if (!edit(file)) {
        this.reading++
        this.seen = read
        return
      }
      // Copied, not moved: if the write fails the unreadable file still stands and still refuses.
      if (read === null) await copyFile(this.path, `${this.path}.unreadable-${this.clock()}`)
      if (file.cantRead?.length === 0) delete file.cantRead
      await writeAtomically(this.path, `${JSON.stringify({ version: 1, ...file }, null, 2)}\n`)
      this.reading++
      this.seen = file
    })
    this.writes = work.catch(() => undefined)
    return work
  }
}

function keysFileOf(parsed: unknown): KeysFile {
  const { keys, cantRead } = parsed as Record<string, unknown>
  if (typeof keys !== 'object' || keys === null) throw new Error('no keys')
  const read: KeysFile['keys'] = {}
  for (const [recorded, value] of Object.entries(keys)) {
    const entry = value as Partial<SavedProviderKey>
    if (typeof entry.key !== 'string' || entry.key === '') throw new Error('no key')
    read[recorded] = {
      key: entry.key,
      setAt: typeof entry.setAt === 'number' && Number.isFinite(entry.setAt) ? entry.setAt : null,
    }
  }
  const unread = Array.isArray(cantRead) ? cantRead.filter((one) => typeof one === 'string') : []
  return { keys: read, ...(unread.length > 0 ? { cantRead: unread } : {}) }
}
