import type { IpcRenderer } from 'electron'
import {
  PHONE_ACCESS_CHANNELS,
  PHONE_ACCESS_WINDOW_ARGUMENT,
  type PhoneAccessClient,
  type PhoneAccessState,
} from '../shared/phone-access-setting'
import { subscription } from './runtime-command'

/** Offered only to a window main gave the phone access argument; a normal build has none. */
export function phoneAccessBridge(
  ipcRenderer: Pick<IpcRenderer, 'invoke'>,
  argv: readonly string[],
): { phoneAccess?: PhoneAccessClient } {
  if (!argv.includes(PHONE_ACCESS_WINDOW_ARGUMENT)) return {}
  const onShow = subscription<undefined>(PHONE_ACCESS_CHANNELS.show)
  return {
    phoneAccess: Object.freeze({
      read: () => ipcRenderer.invoke(PHONE_ACCESS_CHANNELS.read) as Promise<PhoneAccessState>,
      start: () => ipcRenderer.invoke(PHONE_ACCESS_CHANNELS.start) as Promise<PhoneAccessState>,
      stop: () => ipcRenderer.invoke(PHONE_ACCESS_CHANNELS.stop) as Promise<PhoneAccessState>,
      onChanged: subscription<PhoneAccessState>(PHONE_ACCESS_CHANNELS.changed),
      onShow: (listener: () => void) => onShow(() => listener()),
    }),
  }
}
