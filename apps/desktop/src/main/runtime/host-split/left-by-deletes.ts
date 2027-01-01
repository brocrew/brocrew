import { withDeadline } from '@brobot2/runtime'
import { theKeyAfter } from '@brobot2/runtime/remote'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { itsServerWasRemoved, recordedServerLaunch } from '../host-connections'
import type { LeftOnAServer, RuntimeHostDeps } from '../host-dependencies'

type Server = NonNullable<ReturnType<NonNullable<RuntimeHostDeps['door']['serverFor']>>>

/**
 * Ends what a server runs for the conversation it knows by this key, and waits for its exit.
 *
 * A reopen whose link was lost before it was answered was never recorded: what its server runs
 * for it is known by the key after the recorded one.
 * An agent host that answers but never reports the program's exit would hold whoever asks.
 */
export async function endOnItsServer(
  server: Server,
  recorded: string,
  cwd: string,
  isAnother: () => boolean = () => false,
  nextStatus?: Awaited<ReturnType<Server['runtime']['checkStatus']>>,
): Promise<void> {
  const keys = [
    [theKeyAfter(recorded), nextStatus],
    [recorded, undefined],
  ] as const
  for (const [key, known] of keys) {
    const observed = known ?? (await server.runtime.checkStatus(key))
    if (observed.status === 'gone') continue
    if (isAnother()) return
    const { status, session } = await server.runtime.reconnect(key, undefined, cwd)
    if (session && !session.released) {
      const exited = session.awaitProcessExit?.()
      await session.close()
      await exited
    } else if (session) session.dispose()
    else if (status !== 'gone') throw new Error('Its program there is still starting.')
  }
}

/**
 * Deleted conversations their servers may still run, also those this app stopped while the server
 * was away. Nothing of them is kept but where each is found there, until it is ended.
 */
export class LeftByDeletes {
  private left: readonly LeftOnAServer[] | undefined

  constructor(
    private readonly deps: () => Pick<RuntimeHostDeps, 'store' | 'door' | 'leftOnServers'>,
    private readonly timeoutMs: () => number,
    /** One is ended or waits for the next look. */
    private readonly moved: () => void,
  ) {}

  private all(): readonly LeftOnAServer[] {
    return (this.left ??= this.deps().leftOnServers?.read() ?? [])
  }

  private write(left: readonly LeftOnAServer[]): void {
    this.left = left
    try {
      this.deps().leftOnServers?.write(left)
    } catch (error) {
      // It still holds in this run.
      console.warn(`Could not keep what deletes left on servers: ${errorMessage(error)}`)
    }
  }

  any(): boolean {
    return this.all().length > 0
  }

  /** Where each is found on its server, read from the records a delete is about to remove. */
  of(tree: readonly string[]): readonly LeftOnAServer[] {
    const { store, door } = this.deps()
    return tree.flatMap((id) => {
      const provider = store.recordedOne(id)?.provider
      const launch = recordedServerLaunch(store, id)
      if (!provider || !launch) return []
      const { connectionId, serverSessionKey } = launch
      if (itsServerWasRemoved(door, provider, connectionId)) return []
      return [{ provider, connectionId, serverSessionKey }]
    })
  }

  /** Their records are gone: each is ended at once if it can be, else as soon as it can. */
  end(left: readonly LeftOnAServer[]): void {
    if (left.length === 0) return
    this.write([...this.all(), ...left])
    for (const one of left) void this.endOne(one).then(this.moved)
  }

  async endEach(): Promise<void> {
    await Promise.all(this.all().map((one) => this.endOne(one)))
  }

  private async endOne(one: LeftOnAServer): Promise<void> {
    const { provider, connectionId, serverSessionKey } = one
    const { door } = this.deps()
    try {
      const server = door.serverFor?.(provider, connectionId)
      if (server)
        await withDeadline(
          endOnItsServer(server, serverSessionKey, ''),
          this.timeoutMs(),
          'the close of a deleted conversation on its server',
        )
      else if (!itsServerWasRemoved(door, provider, connectionId)) return
      this.write(this.all().filter((other) => other !== one))
    } catch {
      // It is asked again at the next look.
    }
  }
}
