import { join } from 'node:path'
import { WORKER_OUTPUT_DIRNAME } from '../../shared/storage'
import { backupsDir, databaseFile, recoveryDir, SIDECARS } from '../recovery/layout'
import { providerHomesRoot } from '../profiles'
import { resourcesRoot } from '../resources/resources'
import { pastedImagesRoot } from '../runtime/pasted-image'
import { brobotWorkspace } from '../runtime/workspace'
import { tempFolder } from '../temp-files/folder'
import { defaultDataFolder } from '../data-folder'
import { workspacesIn, workspaceListFile, NEW_WORKSPACES_FOLDER } from '../workspaces'
import { readRoutingFile } from '../workspace-routing-store'
import { pluginStorageLayout } from '../plugins/root-selection'
import { defaultPluginRoot } from '../plugins/supervisor/client'
import { httpCacheFolder } from './cache'
import { toolCacheFolders } from './tool-caches'
import type { StorageRoots } from './engine'

export function storageRoots(
  data: string,
  plugins: string | null | undefined,
  appData: string | null,
  sessionStorage: string | null,
  home: string,
): StorageRoots {
  return {
    data,
    workspace: brobotWorkspace(data),
    providers: providerHomesRoot(data),
    output: join(data, WORKER_OUTPUT_DIRNAME),
    temp: tempFolder(data),
    database: [databaseFile(data), ...SIDECARS.map((suffix) => databaseFile(data) + suffix)],
    backups: [backupsDir(data), recoveryDir(data)],
    recovery: recoveryDir(data),
    plugins,
    sharedPlugins: appData ? join(appData, '@brobot2', 'shared') : null,
    cache: httpCacheFolder(sessionStorage),
    resources: resourcesRoot(data),
    pasted: pastedImagesRoot(data),
    toolCaches: toolCacheFolders(home, process.platform, process.env['LOCALAPPDATA']),
    ...(appData ? { roaming: join(appData, '@brobot2') } : {}),
  }
}

/** Refresh the existing chooser lists for each request; never inspect a workspace's contents here. */
export function storageScope(
  roots: StorageRoots,
  appData: string | null,
  home?: string,
): StorageRoots {
  if (!appData) return roots
  const workspaceRoots = [defaultDataFolder(appData)]
  let scopeIncomplete: true | undefined
  for (const packaged of [false, true]) {
    try {
      const file = workspaceListFile({ appData, userData: roots.data, hidden: false, packaged })
      workspaceRoots.push(...workspacesIn(readRoutingFile(file)?.value).map((row) => row.path))
    } catch {
      scopeIncomplete = true
    }
  }
  let pluginLayout: ReturnType<typeof pluginStorageLayout> | undefined
  try {
    pluginLayout = pluginStorageLayout(appData, roots.data, defaultPluginRoot(appData))
  } catch {
    scopeIncomplete = true
  }
  return {
    ...roots,
    workspaceRoots,
    workspaceHome: home ? join(home, NEW_WORKSPACES_FOLDER) : undefined,
    pluginLayout,
    scopeIncomplete,
  }
}
