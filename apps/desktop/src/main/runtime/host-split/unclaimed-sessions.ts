import { type RuntimeEventSink } from '../conversation-caller'
import { type Provider } from '@brobot2/shared'

/** What is true of one session this host is running that nobody owns (336 §2.4). */
interface UnclaimedBase {
  readonly sessionId: string
  readonly since: number
  readonly commandedBy: string | null
}

export type UnclaimedSession =
  | (UnclaimedBase & {
      /** Reserved; the provider has not arrived. There is nothing to describe and nobody to ask. */
      readonly running: false
    })
  | (UnclaimedBase & {
      readonly running: true
      readonly provider: Provider
      readonly cwd: string
      readonly waitingForAHuman: boolean
    })

const NO_SURFACE: RuntimeEventSink = {
  ownerId: 'no surface asked for this session',
  aPersonIsBehindIt: false,
  alive: false,
  send() {},
  sendLiveness() {},
}

const CHECKING_A_FOLDER = 'checking-a-folder'

export { CHECKING_A_FOLDER, NO_SURFACE }
