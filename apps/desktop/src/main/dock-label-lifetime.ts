import { join } from 'node:path'
import { app, nativeImage, type NativeImage } from 'electron'
import { DOCK_LABEL_CHANNELS, isDockLabelChange } from '../shared/dock-label'
import { ipcMain } from './app-ipc'
import { defaultDataFolder } from './data-folder'
import {
  carefulWorkspaceName,
  startDockLabel,
  startingColourFromList,
  type DockLabelHost,
} from './dock-label'
import { samePath } from './same-folder'
import { workspaceListFile } from './workspaces'

export function createDockLabelLifetime(hidden: () => boolean) {
  let dockLabel: Promise<DockLabelHost> | undefined

  function showTheLogoInTheDock(): void {
    if (!app.dock) return
    const logo = join(__dirname, '../../build/icon-1024.png')
    const image = nativeImage.createFromPath(logo)
    if (image.isEmpty()) {
      console.error(`BroCrew could not read its logo at ${logo}, so the Dock shows Electron's icon`)
      return
    }
    app.dock.setIcon(image)
  }

  function startTheDockLabel(): void {
    const userData = app.getPath('userData')
    const dock = app.dock
    const pictures = app.isPackaged ? process.resourcesPath : join(__dirname, '../../build')
    const defaultFolder = defaultDataFolder(app.getPath('appData'))
    const startingColour = startingColourFromList({
      here: userData,
      listFile: workspaceListFile({
        appData: app.getPath('appData'),
        userData,
        hidden: hidden(),
        packaged: app.isPackaged,
      }),
      defaultFolder,
    })
    dockLabel = Promise.resolve(
      startDockLabel({
        folder: userData,
        workspaceName: () => carefulWorkspaceName(userData, samePath(userData, defaultFolder)),
        startingColour,
        iconPath: join(pictures, 'icon-1024.png'),
        lettersPath: join(pictures, 'dock-letters.png'),
        images: nativeImage,
        ...(dock && !hidden()
          ? {
              dock: {
                show: (image: NativeImage) => dock.setIcon(image),
                restore: () =>
                  app.isPackaged
                    ? dock.setIcon(null as unknown as NativeImage)
                    : showTheLogoInTheDock(),
              },
            }
          : {}),
      }),
    )
    ipcMain.handle(DOCK_LABEL_CHANNELS.read, async () => (await dockLabel!).read())
    ipcMain.handle(DOCK_LABEL_CHANNELS.set, async (_event, change: unknown) => {
      if (!isDockLabelChange(change)) throw new Error('Invalid Dock label change.')
      return (await dockLabel!).set(change)
    })
  }

  function stop(): void {
    void dockLabel?.then((label) => label.stop())
  }

  return { showTheLogoInTheDock, startTheDockLabel, stop }
}
