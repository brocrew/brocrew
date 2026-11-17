import type {
  InstalledPluginDescriptor,
  PluginInstallationSnapshot,
  PluginStateLocation,
} from '../../lifecycle'
import { GlobalPluginState } from './plugin-state/state/store'

export async function runPluginSupervisor(configPath: string, digest: string): Promise<void> {
  const { startPluginSupervisor } = await import('./plugin-state/supervisor/runner')
  await startPluginSupervisor(configPath, digest)
}

export async function observeInstallations(
  options: PluginStateLocation,
): Promise<PluginInstallationSnapshot> {
  return GlobalPluginState.observeInstallations(options)
}

export async function readInstalledPluginDescriptor(
  options: PluginStateLocation,
  id: string,
): Promise<InstalledPluginDescriptor | null> {
  return GlobalPluginState.readInstalledPackage(options, id)
}
