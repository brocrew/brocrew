import { app, dialog, nativeImage, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { theZoneReadNow, type LocalZone } from '../../shared/local-time'
import type {
  ProvidersChangedMessage,
  RuntimeChangeMessage,
  RuntimeStatesMessage,
} from '../../shared/runtime-ipc'
import type { ThemeChanged } from '../../shared/theme-library'
import type { ThemeStore } from '../themes/store'
import type { PhoneAccessState } from '../../shared/phone-access-setting'
import type { MainThreadWork } from '../stall-watch'
import type { RuntimeEventSink } from '../runtime/conversation-caller'
import { aCommandsKind, executeRuntimeCommand, webContentsSink } from '../runtime/ipc'
import { pastedImagesRoot, saveSentFileStream } from '../runtime/pasted-image'
import type { RuntimeHost } from '../runtime/runtime-host'
import { servePhone, type PhoneAccess } from './phone-access'
import { phoneAccessSwitch } from './phone-access-switch'
import { givenFiles } from './given-file'
import { sentPictures } from './sent-picture'
import { askingAs } from '../window-read-askers'

export function desktopPhoneAccess(assets: string, themes: () => ThemeStore) {
  let told: (state: PhoneAccessState) => void = () => {}
  const access = phoneAccessSwitch<WebContents>({
    failed: () => dialog.showErrorBox('Phone access', 'Could not open phone access.'),
    changed: (state) => told(state),
  })
  /** The sink of a window the phone may speak as: it reaches the window and the phone. */
  function sinkFor(owner: WebContents, timing?: Pick<MainThreadWork, 'start'>): RuntimeEventSink {
    return webContentsSink(owner, timing, access.mirror(owner))
  }
  // The sink the phone's commands use. Built while its window is open: a closed one has no id.
  let speaking: { owner: WebContents; sink: RuntimeEventSink } | undefined
  function speakAs(owner: WebContents): RuntimeEventSink {
    if (speaking?.owner !== owner) speaking = { owner, sink: sinkFor(owner) }
    return speaking.sink
  }
  async function serve(host: RuntimeHost, owner: WebContents): Promise<PhoneAccess | undefined> {
    if (!existsSync(join(assets, 'phone.html'))) {
      dialog.showErrorBox('Phone access', 'Phone access is unavailable.')
      return undefined
    }
    const address = Object.values(networkInterfaces())
      .flat()
      .find(
        (item) =>
          item?.family === 'IPv4' &&
          !item.internal &&
          /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(item.address),
      )
    if (!address) {
      dialog.showErrorBox('Phone access', 'Connect your computer to Wi-Fi.')
      return undefined
    }
    const files = pastedImagesRoot(app.getPath('userData'))
    // Linux has no thumbnails of its own.
    const pictureAt = sentPictures(
      process.platform === 'linux' ? null : nativeImage.createThumbnailFromPath,
    )
    speakAs(owner)
    return servePhone({
      host: address.address,
      assets,
      themes: themes(),
      command: (input) =>
        askingAs(
          `phone ${aCommandsKind(input)}`,
          () => executeRuntimeCommand(host, speakAs(access.owner() ?? owner), input),
          true,
        ),
      localZone: theZoneReadNow,
      handFile: async (file, cwd) => [await saveSentFileStream(files, file, cwd)],
      givenFile: givenFiles(host),
      sentPicture: async (...place) => {
        const path = host.attachedPath(...place)
        return path === null ? null : pictureAt(path)
      },
    })
  }
  return {
    start(host: RuntimeHost, owner: WebContents): Promise<PhoneAccessState> {
      return access.start(owner, () => serve(host, owner))
    },
    state: access.state,
    /** Told every time access turns on or off. */
    onAccess(listener: (state: PhoneAccessState) => void): void {
      told = listener
    },
    themeChanged(message: ThemeChanged): void {
      access.served()?.publish({ kind: 'theme', message })
    },
    zoneMoved(zone: LocalZone): void {
      access.served()?.publish({ kind: 'zone', zone })
    },
    changed(message: RuntimeChangeMessage): void {
      access.served()?.publish({ kind: 'change', message })
    },
    providersMoved(message: ProvidersChangedMessage): void {
      access.served()?.publish({ kind: 'providers', message })
    },
    statesMoved(message: RuntimeStatesMessage): void {
      const served = access.served()
      if (!served || message.moved.length === 0) return
      served.publish({ kind: 'states', message: { ...message, kept: [] } })
    },
    sinkFor,
    keepAfterClose: access.keepAfterClose,
    opened(owner: WebContents): void {
      access.opened(owner)
      if (access.owner() === owner) speakAs(owner)
    },
    endLinks(): void {
      access.served()?.endLinks()
    },
    wake(): void {
      access.served()?.wake()
    },
    stop: access.stop,
  }
}
