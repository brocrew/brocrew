import { PHONE_ACCESS_CHANNELS, type PhoneAccessState } from '../../shared/phone-access-setting'

interface Owner {
  send(channel: string): void
}

/**
 * The Settings card's start, stop and read. The View menu's `show` opens Settings, General in
 * the owner window and starts the same access the card does.
 */
export function registerPhoneAccessIpc<O extends Owner>(
  ipc: { handle(channel: string, listener: (event: { sender: O }) => unknown): void },
  phone: {
    start(owner: O): Promise<PhoneAccessState>
    stop(): void
    state(): PhoneAccessState
  },
): { show(owner: O): Promise<PhoneAccessState> } {
  ipc.handle(PHONE_ACCESS_CHANNELS.read, () => phone.state())
  ipc.handle(PHONE_ACCESS_CHANNELS.start, (event) => phone.start(event.sender))
  ipc.handle(PHONE_ACCESS_CHANNELS.stop, () => {
    phone.stop()
    return phone.state()
  })
  return {
    show(owner) {
      owner.send(PHONE_ACCESS_CHANNELS.show)
      return phone.start(owner)
    },
  }
}
