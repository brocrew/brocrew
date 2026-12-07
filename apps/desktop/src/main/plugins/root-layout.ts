import { join } from 'node:path'

export const PLUGIN_ROOT_MARKER = 'plugin-root.json'
export const pluginSlotRoot = (parent: string, slot: string): string =>
  join(parent, `plugins-${slot}`)
export const selectsDefaultPlugins = (markerPresent: boolean, selected: boolean): boolean =>
  !markerPresent && !selected

export interface PluginStorageLayout {
  readonly marker: string
  readonly defaultRoot: string
  readonly selections: readonly { workspace: string; root: string }[]
}
