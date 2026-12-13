import { join } from 'node:path'

export const PLUGIN_ROOT_MARKER = 'plugin-root.json'
/** The plugin host runs in this folder of a plugin root. */
export const pluginHostRoot = (pluginRoot: string): string => join(pluginRoot, 'host')
/** One plugin's own folder under a plugin root: its `files`, `downloads` and `tmp` are in it. */
export const pluginHome = (pluginRoot: string, id: string): string =>
  join(pluginHostRoot(pluginRoot), 'data', id)
export const pluginSlotRoot = (parent: string, slot: string): string =>
  join(parent, `plugins-${slot}`)
export const selectsDefaultPlugins = (markerPresent: boolean, selected: boolean): boolean =>
  !markerPresent && !selected

export interface PluginStorageLayout {
  readonly marker: string
  readonly defaultRoot: string
  readonly selections: readonly { workspace: string; root: string }[]
}
