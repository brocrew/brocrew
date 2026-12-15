import type { PhoneAccessState } from '../../shared/phone-access-setting'
import type { RuntimeEventSink } from '../runtime/conversation-caller'
import type { PhoneAccess } from './phone-access'

/** The app window phone access speaks as: the phone opens and answers conversations as it. */
export interface PhoneOwner {
  isDestroyed(): boolean
}

/**
 * One phone access at a time. Settings and the View menu both turn it on with `start`; only Stop
 * and quit end it. Every change is told to `changed`.
 *
 * The phone speaks as the window that turned it on. When that window closes, the phone keeps
 * speaking as it and keeps what it holds open; the next window to open takes over, as it does
 * after a close with no phone.
 */
export function phoneAccessSwitch<Owner extends PhoneOwner>(options: {
  failed(): void
  changed(state: PhoneAccessState): void
}) {
  let active: { access: PhoneAccess; owner: Owner } | undefined
  let starting: Promise<PhoneAccessState> | undefined
  let stops = 0
  // What the closed owner's close would have let go, done once the phone no longer speaks as it.
  let letGo: (() => void) | undefined

  const state = (): PhoneAccessState =>
    active ? { on: true, qr: active.access.qr, link: active.access.scanUrl } : { on: false }

  function letGoOfTheClosedOwner(): void {
    const closed = letGo
    letGo = undefined
    closed?.()
  }

  function stop(): void {
    stops += 1
    const ending = active
    if (!ending) return
    active = undefined
    letGoOfTheClosedOwner()
    void ending.access.stop().catch(() => {})
    options.changed(state())
  }

  async function begin(
    owner: Owner,
    serve: () => Promise<PhoneAccess | undefined>,
  ): Promise<PhoneAccessState> {
    const before = stops
    let access: PhoneAccess | undefined
    try {
      access = await serve()
    } catch {
      if (before === stops) options.failed()
      return state()
    }
    if (!access) return state()
    if (before !== stops) {
      await access.stop().catch(() => {})
      return state()
    }
    active = { access, owner }
    options.changed(state())
    return state()
  }

  function servedFor(owner: Owner): PhoneAccess | undefined {
    return active?.owner === owner ? active.access : undefined
  }

  return {
    state,
    /** `serve` answers undefined after saying itself why access can't start. */
    start(owner: Owner, serve: () => Promise<PhoneAccess | undefined>): Promise<PhoneAccessState> {
      if (active) return Promise.resolve(state())
      starting ??= begin(owner, serve).finally(() => {
        starting = undefined
      })
      return starting
    },
    stop,
    /** The window the phone speaks as, while access is on. */
    owner(): Owner | undefined {
      return active?.owner
    },
    /** The serving access, only when `owner` is the window it speaks as. */
    servedFor,
    served(): PhoneAccess | undefined {
      return active?.access
    },
    /**
     * The phone's half of `owner`'s event sink: what reaches the window reaches the phone too, and
     * the sink stays alive while the phone speaks as the window, open or closed.
     */
    mirror(owner: Owner): Pick<RuntimeEventSink, 'send' | 'sendLiveness' | 'alive'> {
      return {
        send: (message) => servedFor(owner)?.publish({ kind: 'event', message }),
        sendLiveness: (message) => servedFor(owner)?.publish({ kind: 'liveness', message }),
        get alive() {
          return servedFor(owner) !== undefined
        },
      }
    },
    /**
     * `owner` closed. If the phone speaks as it, the phone keeps what it holds open and `release`
     * waits until the phone no longer does; answers whether it waits.
     */
    keepAfterClose(owner: Owner, release: () => void): boolean {
      if (servedFor(owner) === undefined) return false
      letGo = release
      return true
    },
    /**
     * A new app window. If the window the phone speaks as has closed, the phone speaks as this one:
     * the closed window's conversations are let go, and the phone links again to read everything
     * as the new window.
     */
    opened(owner: Owner): void {
      if (!active || !active.owner.isDestroyed()) return
      active.owner = owner
      letGoOfTheClosedOwner()
      active.access.endLinks()
      active.access.wake()
    },
  }
}
