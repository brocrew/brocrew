import { onMounted, onUnmounted, ref, type Ref } from 'vue'
import type { PhoneWire } from '../client-provider/phone'
import type { RuntimeChangeMessage, RuntimeStatesMessage } from '../../../shared/runtime-ipc'
import { readableError } from '../lib/session-record'

// The last delay repeats while the page is open, so the phone finds the Mac when it is back.
const RETRY_DELAYS = [0, 500, 1_000, 2_000, 5_000]
const STAYS_AWAY_AFTER_MS = 20_000

/** What the page does with a link; when there is one, and when to try again, is decided here. */
export interface PhoneLinkHeard {
  /** A new link stands. `isCurrent` answers whether it is still the one in use. */
  ready(isCurrent: () => boolean): void
  moved(message: RuntimeChangeMessage): void
  states(message: RuntimeStatesMessage): void
  /** The Mac's theme changed. */
  theme(): void
}

export interface PhoneLink {
  readonly connected: Ref<boolean>
  /** Why the phone has no link to the Mac, or null while it has one. */
  readonly linkError: Ref<string | null>
  /**
   * No link for longer than a computer that is there takes, so scanning again may be what helps.
   * The page can't tell a BroCrew that was restarted from one that is asleep.
   */
  readonly staysAway: Ref<boolean>
  /** Whether the link in use now is still open and in use, asked again after a read. */
  holding(): () => boolean
}

/**
 * The phone's link to the Mac while the page is open: paired and opened with the page, tried again
 * when it is lost, and at once when the phone wakes up or has a network again.
 */
export function usePhoneLink(
  wire: Pick<PhoneWire, 'scan' | 'subscribe' | 'wentOn'>,
  heard: PhoneLinkHeard,
): PhoneLink {
  const connected = ref(false)
  const linkError = ref<string | null>(null)
  const staysAway = ref(false)
  let socket: WebSocket | undefined
  let stopped = false
  /** The computer took this phone's code, now or before this page was loaded. */
  let paired = false
  /** An attempt given up because the phone is back, until its end is heard and the next begins. */
  let dropped: WebSocket | null = null
  let retry = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let awayTimer: ReturnType<typeof setTimeout> | undefined
  /** Counts from the moment the link is lost, and anew each time the phone is looked at again. */
  function countTheWait(): void {
    staysAway.value = false
    clearTimeout(awayTimer)
    awayTimer = setTimeout(() => (staysAway.value = true), STAYS_AWAY_AFTER_MS)
  }

  function connect(): void {
    if (stopped || (socket && socket.readyState < WebSocket.CLOSING)) return
    clearTimeout(retryTimer)
    connected.value = false
    const next = wire.subscribe({
      ready: () => {
        connected.value = true
        linkError.value = null
        staysAway.value = false
        clearTimeout(awayTimer)
        paired = true
        retry = 0
        heard.ready(() => socket === next)
      },
      theme: heard.theme,
      isCurrent: () => socket === next,
      moved: heard.moved,
      states: heard.states,
      closed: () => {
        if (socket !== next) return
        dropped = null
        if (connected.value) countTheWait()
        connected.value = false
        linkError.value = 'Connection lost.'
        if (!paired) {
          staysAway.value = true
          return
        }
        retryTimer = setTimeout(connect, RETRY_DELAYS[Math.min(retry, RETRY_DELAYS.length - 1)])
        retry += 1
      },
    })
    socket = next
  }
  function wake(): void {
    wire.wentOn()
    retry = 0
    // One still opening began while the phone was away and may hang until it is given up. The next
    // begins once it is closed: a browser lets a second one to the same place wait for the first.
    if (paired && socket?.readyState === WebSocket.CONNECTING) {
      dropped = socket
      socket.close()
    }
    if (!connected.value && paired) countTheWait()
    if (dropped === null) connect()
  }
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') wake()
  }
  onMounted(async () => {
    try {
      if (await wire.scan()) {
        paired = true
        countTheWait()
        connect()
      } else linkError.value = 'Could not pair with your computer.'
    } catch (error) {
      linkError.value = readableError(error)
    }
    staysAway.value = linkError.value !== null
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', onVisible)
  })
  onUnmounted(() => {
    stopped = true
    clearTimeout(retryTimer)
    clearTimeout(awayTimer)
    window.removeEventListener('online', wake)
    document.removeEventListener('visibilitychange', onVisible)
    socket?.close()
  })

  return {
    connected,
    linkError,
    staysAway,
    holding() {
      const held = socket
      return () => held === socket && held?.readyState === WebSocket.OPEN
    },
  }
}
